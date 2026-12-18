import { createClient } from "npm:@supabase/supabase-js@2.89.0";

const origin = "https://lgcc-preview.pages.dev";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function reply(status: number, message: string) {
  return new Response(JSON.stringify({ message }), { status, headers });
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST" || request.headers.get("origin") !== origin) {
    return reply(403, "Open Pool Admin to create a staff login.");
  }
  const auth = request.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return reply(401, "Sign in first.");

  const { data: identity, error: authError } = await admin.auth.getUser(auth.slice(7));
  if (authError || !identity.user) return reply(401, "Sign in again.");
  const { data: allowed, error: permissionError } = await admin.rpc("can_create_pool_staff", {
    p_actor: identity.user.id,
  });
  if (permissionError) return reply(503, "Could not verify Pool Admin access. Try again.");
  if (!allowed) return reply(403, "Pool timekeeping access is required.");

  const input = await request.json().catch(() => null);
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input?.password === "string" ? input.password : "";
  if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return reply(400, "Enter a staff name and a valid email address.");
  }
  if (password.length < 12 || new TextEncoder().encode(password).length > 72 || password.trim() !== password) {
    return reply(400, "Use a password with at least 12 characters and no leading or trailing spaces.");
  }

  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    app_metadata: { lgcc_pool_staff: true },
  });
  if (error || !data.user) {
    if (["email_exists", "user_already_exists"].includes(error?.code ?? "")) {
      return reply(409, "That email already has a login. Use a separate email for this Pool Staff login.");
    }
    return reply(400, "Could not create the login. Check the email and password, then try again.");
  }

  const { error: saveError } = await admin.rpc("register_pool_staff", {
    p_user: data.user.id, p_name: name, p_email: email,
  });
  if (saveError) {
    const { error: cleanupError } = await admin.auth.admin.deleteUser(data.user.id);
    if (cleanupError) console.error("Pool account cleanup failed", data.user.id, cleanupError.code);
    return reply(500, cleanupError ? "The login could not be attached. Contact the club office."
      : "Could not save the staff record. Try again.");
  }
  return reply(201, "Pool staff login created.");
});
