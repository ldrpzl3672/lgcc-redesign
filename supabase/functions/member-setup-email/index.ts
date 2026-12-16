import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { createClient } from "npm:@supabase/supabase-js@2";

const origin = "https://lgcc-preview.pages.dev";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};
const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
const from = Deno.env.get("LGCC_SETUP_FROM");
const mailKey = Deno.env.get("RESEND_API_KEY");
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, serviceKey, options);
const encoder = new TextEncoder();
const tokenKey = crypto.subtle.importKey("raw", encoder.encode(serviceKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), {headers,status});
}
function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2,"0")).join("");
}
async function secretToken(id) {
  return hex(await crypto.subtle.sign("HMAC",await tokenKey,encoder.encode("lgcc-member-email-v1:" + id)));
}
async function tokenHash(token) {
  return hex(await crypto.subtle.digest("SHA-256",encoder.encode(token)));
}

async function gmailConfig() {
  const {data, error} = await admin.rpc("member_setup_gmail_config");
  if (error) throw error;
  if (!data || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(data.url)) return null;
  if (data.key) return data;
  const {privateKey} = generateKeyPairSync("rsa", {modulusLength:2048, publicExponent:65537});
  const saved = await admin.rpc("member_setup_gmail_config", {
    p_private_key:privateKey.export({type:"pkcs8",format:"pem"})
  });
  if (saved.error) throw saved.error;
  return saved.data;
}

async function gmailRequest(gmail, details) {
  const payload = JSON.stringify({...details, expires:Date.now() + 120000});
  const signature = sign("sha256", encoder.encode(payload), gmail.key).toString("hex");
  const response = await fetch(gmail.url, {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({payload,signature}),
    signal:AbortSignal.timeout(15000)
  });
  return response.ok ? await response.json() : {state:"unavailable"};
}

Deno.serve(async req => {
  if (req.method === "GET" && new URL(req.url).searchParams.get("gmail") === "public-key") {
    try {
      const gmail = await gmailConfig();
      if (!gmail?.key) return reply({message:"Gmail sender is not configured."},404);
      const {n} = createPublicKey(createPrivateKey(gmail.key)).export({format:"jwk"});
      return reply({modulus:n});
    } catch {
      return reply({message:"The sender key could not be prepared."},503);
    }
  }
  if (req.method === "OPTIONS") return new Response(null,{headers});
  const authorization = req.headers.get("Authorization");
  if (req.method !== "POST" || req.headers.get("origin") !== origin || !authorization) {
    return reply({message:"Membership office access is required."},403);
  }
  const caller = createClient(url,anonKey,{...options,global:{headers:{Authorization:authorization}}});
  try {
    const allowed = await caller.rpc("can_send_member_setup_email");
    if (allowed.data !== true) return reply({message:"Membership office access is required."},403);
    const body = await req.json();
    const gmail = await gmailConfig();
    if (body?.action === "status") {
      const ready = gmail ? (await gmailRequest(gmail, {action:"health"})).state === "ready" : Boolean(from && mailKey);
      return reply({configured:ready,dailyLimit:ready && gmail ? 100 : null});
    }
    if (!gmail && (!from || !mailKey)) return reply({message:"The club email sender has not been connected."},503);
    if (body?.action !== "send" || typeof body.number !== "string" || !body.number.trim()
        || body.number.length>40 || typeof body.email !== "string" || body.email.length>254) {
      return reply({message:"Enter a member number and email address."},400);
    }

    const id = crypto.randomUUID();
    const candidate = await secretToken(id);
    const {data:mail,error} = await caller.rpc("reserve_member_setup_email",{
      p_number:body.number.trim(),p_email:body.email.trim().toLowerCase(),
      p_hash:await tokenHash(candidate),p_delivery:id,p_resend:body.resend===true
    });
    if (error || !mail) return reply({message:error?.message || "Could not prepare this email."},400);
    if (mail.state !== "pending") return reply({state:mail.state,username:mail.username});

    const token = mail.id === id ? candidate : await secretToken(mail.id);
    if (await tokenHash(token) !== mail.hash) return reply({message:"This invitation could not be retried. Contact the club office."},503);
    const link = origin + "/members#member-setup=" + token;
    const subject = "Set up your LGCC member account";
    const text = "Your LGCC username is " + mail.username + ".\n\nUse this one-time link to choose your password. The link expires seven days after it was prepared.\n\n" + link;
    if (gmail) {
      const result = await gmailRequest(gmail, {
        action:"send",id:mail.id,to:mail.email,username:mail.username,link
      });
      if (result.state !== "accepted") {
        if (result.state === "daily_limit") {
          return reply({code:"daily_limit",message:"The Gmail sending limit has been reached. Send the rest after the quota resets."},429);
        }
        if (result.state === "review") {
          return reply({message:"Gmail could not confirm this delivery. Check the sender's Sent mail before reissuing the invitation."},503);
        }
        return reply({message:"The Gmail sender did not accept this invitation. Try again shortly or check the sender configuration."},502);
      }
    } else {
      const message = await fetch("https://api.resend.com/emails", {
        method:"POST",
        headers:{
          Authorization:"Bearer " + mailKey,
          "Content-Type":"application/json",
          "Idempotency-Key":"lgcc-member-setup/" + mail.id
        },
        body:JSON.stringify({
          from,
          to:[mail.email],
          subject,
          text
        }),
        signal:AbortSignal.timeout(12000)
      });
      if (!message.ok) {
        const status = message.status;
        return reply({
          message: status===429 ? "The email service is busy. Retry this invitation shortly."
            : "The email service did not accept this invitation. Check the sender configuration or try again."
        },status===429?429:502);
      }

    }

    const saved = await admin.rpc("accept_member_setup_email",{p_delivery:mail.id});
    if (saved.error) return reply({message:"The provider accepted the email. Retry to confirm its status."},503);
    return reply({state:"accepted",username:mail.username});
  } catch {
    return reply({message:"Email status could not be confirmed. Retry from the setup screen."},503);
  }
});
