import { createHash } from "crypto";

export function hashPassphrase(passphrase: string) {
  const pepper =
    process.env.EMOODITION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "emoodition-dev-secret";

  const normalized = passphrase.normalize("NFKC").trim();

  return createHash("sha256").update(`${pepper}:${normalized}`).digest("hex");
}
