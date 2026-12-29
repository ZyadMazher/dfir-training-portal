import { config } from "../config.js";
import { logger } from "./logger.js";

/** Sends a text message through Twilio's REST API. Without Twilio (development only) the message is logged. */
export async function sendSms(to: string, body: string): Promise<void> {
  const twilio = config.twilio;
  if (!twilio) {
    if (config.isProduction) throw new Error("Text messages are not configured");
    logger.info("dev_sms_not_sent", { to, body });
    return;
  }
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilio.accountSid)}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: to, From: twilio.from, Body: body }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) throw new Error(`SMS provider returned ${response.status}`);
}
