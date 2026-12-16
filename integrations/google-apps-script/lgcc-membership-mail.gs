const DAILY_LIMIT = 100;
const DELIVERY_PREFIX = "delivery:";
const RETENTION_MS = 8 * 24 * 60 * 60 * 1000;

function doPost(event) {
  const properties = PropertiesService.getScriptProperties();
  let request;
  try {
    const envelope = JSON.parse(event.postData.contents);
    if (!verifySignature(envelope)) return respond("denied");
    request = JSON.parse(envelope.payload);
  } catch {
    return respond("invalid");
  }

  const now = Date.now();
  if (!Number.isSafeInteger(request.expires) || request.expires < now || request.expires > now + 180000) {
    return respond("denied");
  }
  if (request.action === "health") {
    MailApp.getRemainingDailyQuota();
    return respond("ready");
  }
  if (request.action !== "send") return respond("invalid");

  const { id, to, username, link } = request;
  if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
      || typeof to !== "string" || to.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)
      || typeof username !== "string" || !/^[a-z0-9._-]{1,43}$/i.test(username)
      || typeof link !== "string" || !/^https:\/\/lgcc-preview\.pages\.dev\/members#member-setup=[a-f0-9]{64}$/.test(link)) {
    return respond("invalid");
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return respond("busy");

  try {
    const now = Date.now();
    const key = DELIVERY_PREFIX + id;
    const records = properties.getProperties();
    if (records[key]) {
      return respond(records[key].startsWith("accepted:") ? "accepted" : "review");
    }

    const cutoff = now - 24 * 60 * 60 * 1000;
    let recent = 0;
    for (const [property, value] of Object.entries(records)) {
      if (!property.startsWith(DELIVERY_PREFIX)) continue;
      const timestamp = Number(value.split(":")[1]);
      if (timestamp > cutoff) recent++;
      if (timestamp < now - RETENTION_MS) properties.deleteProperty(property);
    }

    if (recent >= DAILY_LIMIT || MailApp.getRemainingDailyQuota() < 1) {
      return respond("daily_limit");
    }

    properties.setProperty(key, "attempted:" + now);
    try {
      MailApp.sendEmail({
        to,
        name: "LGCC Membership",
        subject: "Set up your LGCC member account",
        body: "Your LGCC username is " + username + ".\n\n"
          + "Use this one-time link to choose your password. "
          + "The link expires seven days after it was prepared.\n\n" + link
      });
      properties.setProperty(key, "accepted:" + now);
    } catch {
      return respond("review");
    }
    return respond("accepted");
  } finally {
    lock.releaseLock();
  }
}

// Verify the full 2048-bit PKCS#1 v1.5 SHA-256 encoded message against
// the public key issued by LGCC-Member. The private key stays in Supabase.
function verifySignature(envelope) {
  if (!envelope || typeof envelope.payload !== "string" || envelope.payload.length > 2048
      || typeof envelope.signature !== "string" || !/^[a-f0-9]{512}$/.test(envelope.signature)) return false;

  const publicKey = PropertiesService.getScriptProperties().getProperty("LGCC_GMAIL_PUBLIC_MODULUS") || "";
  if (!/^[A-Za-z0-9_-]{342}$/.test(publicKey)) return false;
  const modulus = BigInt("0x" + bytesToHex(Utilities.base64DecodeWebSafe(publicKey + "==")));
  const signature = BigInt("0x" + envelope.signature);
  if (signature >= modulus) return false;

  // Square-and-multiply for the fixed public exponent 65537 (2^16 + 1).
  let verified = signature;
  for (let i = 0; i < 16; i++) verified = (verified * verified) % modulus;
  verified = (verified * signature) % modulus;

  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, envelope.payload, Utilities.Charset.UTF_8);
  const digestInfo = "3031300d060960864801650304020105000420" + bytesToHex(digest);
  const padded = "0001" + "ff".repeat(256 - 3 - digestInfo.length / 2) + "00" + digestInfo;
  return verified.toString(16).padStart(512, "0") === padded;
}

function bytesToHex(bytes) {
  return bytes.map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
}

function respond(state) {
  return ContentService.createTextOutput(JSON.stringify({ state }))
    .setMimeType(ContentService.MimeType.JSON);
}
