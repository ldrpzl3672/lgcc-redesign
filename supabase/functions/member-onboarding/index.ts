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
if (!url || !serviceKey || !anonKey) throw new Error("Supabase Auth configuration is missing.");
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, serviceKey, clientOptions);

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), { headers, status });
}

async function tokenHash(token) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST" || req.headers.get("origin") !== origin) return reply({}, 403);
  try {
    const body = await req.json();
    if (typeof body?.password !== "string" || body.password.length > 256) return reply({}, 400);
    if (body.action === "sign-in") {
      const denied = () => reply({ message: "Check your username and password and try again." }, 401);
      if (typeof body.username !== "string" || !/^[a-z][a-z0-9._-]{1,42}$/.test(body.username)) return denied();
      const { data: email, error } = await admin.rpc("member_login_email", { p_username: body.username });
      if (error || !email) return denied();
      const auth = createClient(url, anonKey, clientOptions).auth;
      const result = await auth.signInWithPassword({ email, password: body.password });
      const session = result.data.session;
      if (!session) return denied();
      return reply({ access_token: session.access_token, refresh_token: session.refresh_token });
    }

    if (body.action !== "setup" || typeof body.token !== "string" || !/^[a-f0-9]{64}$/.test(body.token)) {
      return reply({ message: "This setup link is invalid." }, 400);
    }
    if (body.password.length < 12) return reply({ message: "Use at least 12 characters." }, 400);
    const hash = await tokenHash(body.token);
    const attempt = crypto.randomUUID();
    const params = { p_hash: hash, p_attempt: attempt };
    const { data: invite, error: claimError } = await admin.rpc("claim_member_setup", params);
    if (claimError) return reply({ message: "Could not check this setup link. Try again." }, 503);
    if (!invite) return reply({ message: "This setup link has expired, was already used, or is being used now." }, 400);

    try {
      // A retry can recover an Auth user from a previous attempt only when its
      // server-assigned membership marker matches this invitation.
      const credentials = { password: body.password, email_confirm: true };
      const result = invite.existing_user
        ? await admin.auth.admin.updateUserById(invite.existing_user, credentials)
        : await admin.auth.admin.createUser({
            ...credentials,
            email: invite.email,
            app_metadata: { lgcc_membership_setup: invite.membership_id },
          });
      if (result.error || !result.data.user) {
        if (result.error?.code === "weak_password") {
          return reply({ message: "Choose a stronger password and try again." }, 400);
        }
        if (result.error?.code === "email_exists" || result.error?.code === "user_already_exists") {
          return reply({ message: "An account already uses this email address. Contact the club office for help." }, 409);
        }
        return reply({ message: "Could not set your password. Try again, or contact the club office." }, 503);
      }
      const { error } = await admin.rpc("finish_member_setup", { ...params, p_user: result.data.user.id });
      if (error) return reply({ message: "Could not finish linking your membership. Try again, or contact the club office." }, 503);
      return reply({ username: invite.username });
    } finally {
      await admin.rpc("release_member_setup", params);
    }
  } catch {
    return reply({ message: "Could not complete the request. Try again." }, 400);
  }
});
