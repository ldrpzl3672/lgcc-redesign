const DAILY_LIMIT = 100;
const DELIVERY_PREFIX = "delivery:";
const RETENTION_MS = 8 * 24 * 60 * 60 * 1000;

function doPost(event) {
  const properties = PropertiesService.getScriptProperties();
  const secret = properties.getProperty("LGCC_GMAIL_SETUP_SECRET");
  let request;
  try {
    request = JSON.parse(event.postData.contents);
  } catch {
    return respond("invalid");
  }

  if (!secret || secret.length < 32 || !equalSecrets(secret, request && request.secret)) {
    return respond("denied");
  }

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

function equalSecrets(expected, provided) {
  if (typeof provided !== "string" || provided.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return difference === 0;
}

function respond(state) {
  return ContentService.createTextOutput(JSON.stringify({ state }))
    .setMimeType(ContentService.MimeType.JSON);
}
