import type { MailMessage } from './mailer';

// Plain-text templates. Every message reflects a real backend event; nothing
// here promises a turnaround the team has not confirmed (see docs/quoting-sop.md).

export type EmailTemplate =
  | { template: 'verify-email'; to: string; data: { name: string; link: string } }
  | { template: 'password-reset'; to: string; data: { name: string; link: string } }
  | {
      template: 'request-received';
      to: string;
      data: {
        name: string;
        reference: string;
        service: string;
        outcome: 'instant' | 'estimate' | 'review';
        engineer?: string;
        link: string;
      };
    }
  | {
      template: 'staff-new-request';
      to: string;
      data: { reference: string; service: string; mode: string; customer: string; company: string; link: string };
    }
  | { template: 'quote-issued'; to: string; data: { name: string; reference: string; link: string } }
  | { template: 'quote-followup'; to: string; data: { name: string; reference: string; validUntil: string; link: string } }
  | { template: 'quote-changes-requested'; to: string; data: { reference: string; customer: string; message: string; link: string } }
  | { template: 'order-confirmed'; to: string; data: { name: string; reference: string; total: string; dueNow: string; link: string } }
  | {
      template: 'staff-order-placed';
      to: string;
      data: { reference: string; quote: string; customer: string; total: string; link: string };
    }
  | { template: 'payment-received'; to: string; data: { name: string; reference: string; amount: string; link: string } }
  | { template: 'order-status'; to: string; data: { name: string; reference: string; status: string; note: string; link: string } }
  /** Something changed on a customer's job and they should look at it. */
  | { template: 'job-update'; to: string; data: { name: string; reference: string; headline: string; note: string; link: string } }
  | {
      template: 'team-invite';
      to: string;
      data: { name: string; inviter: string; company: string; role: string; link: string; days: number };
    }
  | { template: 'staff-invite'; to: string; data: { name: string; role: string; link: string } }
  /** A short internal notice to the team's shared inbox. */
  | { template: 'staff-notice'; to: string; data: { subject: string; lines: string[]; link: string } };

export function renderEmail(t: EmailTemplate): MailMessage {
  const sign = '\n\nCADLETE Mfg, custom manufacturing by CADLETE Designs\nAhmedabad · Rajkot · Ludwigsburg';
  switch (t.template) {
    case 'verify-email':
      return {
        to: t.to,
        subject: 'Confirm your email for your CADLETE account',
        text: `Hi ${t.data.name},\n\nPlease confirm your email address to approve quotes and place orders:\n${t.data.link}\n\nThis link expires in 48 hours. If you did not create an account, you can ignore this email.${sign}`,
      };
    case 'password-reset':
      return {
        to: t.to,
        subject: 'Reset your CADLETE password',
        text: `Hi ${t.data.name},\n\nUse this link to choose a new password:\n${t.data.link}\n\nThe link expires in 1 hour and works once. If you did not ask for this, ignore this email; your password stays the same.${sign}`,
      };
    case 'request-received': {
      const line =
        t.data.outcome === 'instant'
          ? 'Your instant quote is saved in your request. You can review it at any time.'
          : t.data.outcome === 'estimate'
            ? 'You received a preliminary estimate. An engineer will review your files before we confirm a firm price.'
            : 'An engineer will review your files and requirements and prepare your quotation.';
      return {
        to: t.to,
        subject: `We received your request ${t.data.reference}`,
        text: `Hi ${t.data.name},\n\nThank you for your ${t.data.service} request (${t.data.reference}).\n${line}${t.data.engineer ? `\n\nYour engineer for this job is ${t.data.engineer}. They are your contact from quote to delivery.` : ''}\n\nView your request:\n${t.data.link}\n\nYour files are confidential. We sign an NDA on request before any work starts.${sign}`,
      };
    }
    case 'staff-new-request':
      return {
        to: t.to,
        subject: `[Portal] New ${t.data.service} request ${t.data.reference} (${t.data.mode})`,
        text: `New request ${t.data.reference}\nService: ${t.data.service}\nRouting: ${t.data.mode}\nCustomer: ${t.data.customer}\nCompany: ${t.data.company}\n\nOpen in admin: ${t.data.link}`,
      };
    case 'quote-issued':
      return {
        to: t.to,
        subject: `Your quotation ${t.data.reference} is ready`,
        text: `Hi ${t.data.name},\n\nYour quotation ${t.data.reference} is ready to review:\n${t.data.link}${sign}`,
      };
    case 'quote-followup':
      return {
        to: t.to,
        subject: `Your quotation ${t.data.reference}: any questions?`,
        text: `Hi ${t.data.name},\n\nYour quotation ${t.data.reference} is valid until ${t.data.validUntil}. If anything should change (material, quantity, finish or timing), reply to this email and an engineer will revise it.\n\n${t.data.link}\n\nTo stop these reminders, reply with "no reminders".${sign}`,
      };
    case 'quote-changes-requested':
      return {
        to: t.to,
        subject: `[Portal] Changes requested on ${t.data.reference}`,
        text: `${t.data.customer} asked for changes to quotation ${t.data.reference}:\n\n${t.data.message}\n\nOpen in admin: ${t.data.link}`,
      };
    case 'order-confirmed':
      return {
        to: t.to,
        subject: `Order ${t.data.reference} confirmed`,
        text: `Hi ${t.data.name},\n\nThank you. Your order ${t.data.reference} is confirmed (total ${t.data.total}).\nAmount due before production starts: ${t.data.dueNow}.\n\nTrack your order and pay online:\n${t.data.link}${sign}`,
      };
    case 'staff-order-placed':
      return {
        to: t.to,
        subject: `[Portal] Order ${t.data.reference} placed from ${t.data.quote}`,
        text: `Customer: ${t.data.customer}\nQuote: ${t.data.quote}\nTotal: ${t.data.total}\n\nOpen in admin: ${t.data.link}`,
      };
    case 'payment-received':
      return {
        to: t.to,
        subject: `Payment received for order ${t.data.reference}`,
        text: `Hi ${t.data.name},\n\nWe received your payment of ${t.data.amount} for order ${t.data.reference}.\n\n${t.data.link}${sign}`,
      };
    case 'order-status':
      return {
        to: t.to,
        subject: `Order ${t.data.reference}: ${t.data.status}`,
        text: `Hi ${t.data.name},\n\nYour order ${t.data.reference} is now: ${t.data.status}.${t.data.note ? `\n\n${t.data.note}` : ''}\n\nTrack your order:\n${t.data.link}${sign}`,
      };
    case 'job-update':
      return {
        to: t.to,
        subject: `${t.data.reference}: ${t.data.headline}`,
        text: `Hi ${t.data.name},\n\n${t.data.note}\n\nOpen the job:\n${t.data.link}${sign}`,
      };
    case 'team-invite':
      return {
        to: t.to,
        subject: `${t.data.inviter} invited you to ${t.data.company} on CADLETE`,
        text: `Hi${t.data.name ? ` ${t.data.name}` : ''},\n\n${t.data.inviter} invited you to join ${t.data.company}'s account on the CADLETE ordering platform, where your team gets quotations, follows orders and reorders parts.\n\nCreate your login here:\n${t.data.link}\n\nThe link works once and expires in ${t.data.days} days. If you were not expecting this, you can ignore this email.${sign}`,
      };
    case 'staff-invite':
      return {
        to: t.to,
        subject: 'Your CADLETE staff account',
        text: `Hi ${t.data.name},\n\nAn administrator created a CADLETE staff account for you (role: ${t.data.role}). Choose your password here:\n${t.data.link}\n\nThe link works once and expires in 72 hours.${sign}`,
      };
    case 'staff-notice':
      return {
        to: t.to,
        subject: `[CADLETE] ${t.data.subject}`,
        text: `${t.data.lines.join('\n')}\n\nOpen in the staff console: ${t.data.link}`,
      };
  }
}
