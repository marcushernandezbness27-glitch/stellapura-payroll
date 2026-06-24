// Email integration (SendGrid in production). Same swap pattern as the CRM
// source and payment processor — one interface, stub now, real client once
// a key exists, selected by the same USE_REAL_INTEGRATIONS flag.

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
}

export interface EmailResult {
  success: boolean;
  error?: string;
}

export interface EmailClient {
  send(message: EmailMessage): Promise<EmailResult>;
}

// Stub never actually sends — callers in dev/demo mode surface content directly
// instead (e.g. the OTP login dev banner) rather than relying on this no-op.
export class StubEmailClient implements EmailClient {
  async send(_message: EmailMessage): Promise<EmailResult> {
    return { success: true };
  }
}

export class SendGridEmailClient implements EmailClient {
  constructor(private apiKey: string, private fromEmail: string) {}

  async send(message: EmailMessage): Promise<EmailResult> {
    const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: message.to }] }],
        from: { email: this.fromEmail },
        subject: message.subject,
        content: [{ type: "text/html", value: message.html }],
      }),
    });

    if (!res.ok) {
      return { success: false, error: `SendGrid ${res.status}: ${await res.text()}` };
    }
    return { success: true };
  }
}

export class ResendEmailClient implements EmailClient {
  constructor(private apiKey: string, private fromEmail: string) {}

  async send(message: EmailMessage): Promise<EmailResult> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.fromEmail,
        to: [message.to],
        subject: message.subject,
        html: message.html,
      }),
    });

    if (!res.ok) {
      return { success: false, error: `Resend ${res.status}: ${await res.text()}` };
    }
    return { success: true };
  }
}
