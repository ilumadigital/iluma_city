import nodemailer from "nodemailer";

function requireMailSettings() {
  if (process.env.CITY_SMTP_ENABLED !== "true") {
    throw new Error("CITY SMTP is not enabled.");
  }
  const user = process.env.CITY_SMTP_USER ?? "";
  const pass = process.env.CITY_SMTP_PASSWORD ?? "";
  const from = process.env.CITY_SMTP_FROM ?? "";
  // Require the sending mailbox and From to match; never relay through personal mailboxes.
  const valid = /^[^\s@]+@iluma\.gr$/i;
  if (!valid.test(user) || from.toLowerCase() !== user.toLowerCase() || pass.length < 1) {
    throw new Error("CITY SMTP mailbox configuration is incomplete.");
  }
  const publicOrigin = process.env.BETTER_AUTH_URL;
  if (publicOrigin !== "https://city.iluma.gr") {
    throw new Error("SMTP password reset requires the real CITY HTTPS origin.");
  }
  return { user, pass, from, publicOrigin };
}

export async function sendCityPasswordResetEmail({ to, url }: {
  to: string;
  url: string;
}): Promise<void> {
  const { user, pass, from, publicOrigin } = requireMailSettings();
  const reset = new URL(url);
  if (reset.origin !== publicOrigin ||
      !/^\\/(?:api\\/auth\\/)?reset-password(?:\\/|$)/.test(reset.pathname)) {
    throw new Error("Refusing a password reset link outside CITY.");
  }
  const transporter = nodemailer.createTransport({
    host: "smtp.hostinger.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 7000,
    greetingTimeout: 7000,
    socketTimeout: 12000,
  });
  await transporter.sendMail({
    from: `ILUMA CITY <${from}>`,
    to,
    subject: "ILUMA CITY — Επαναφορά κωδικού πρόσβασης",
    text: [
      "Ζητήθηκε επαναφορά του κωδικού πρόσβασης στο ILUMA CITY.",
      "",
      "Για να ορίσεις νέο κωδικό, άνοιξε τον παρακάτω σύνδεσμο:",
      url,
      "",
      "Αν δεν έκανες εσύ αυτό το αίτημα, αγνόησε το μήνυμα.",
      "Το 2FA του λογαριασμού σου παραμένει ενεργό.",
    ].join("\n"),
  });
}
