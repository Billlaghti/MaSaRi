const TICKET_SESSION_KEY = 'masari_ticket_session';

export interface TicketSession {
  ticketId: string;
  businessId: string;
  code: string;
  createdAt: number;
}

export function startTicketSession(ticketId: string, businessId: string, code: string): void {
  try {
    localStorage.setItem(
      TICKET_SESSION_KEY,
      JSON.stringify({ ticketId, businessId, code, createdAt: Date.now() } satisfies TicketSession)
    );
  } catch {
    // ignore
  }
}

export function getTicketSession(): TicketSession | null {
  try {
    const raw = localStorage.getItem(TICKET_SESSION_KEY);
    return raw ? (JSON.parse(raw) as TicketSession) : null;
  } catch {
    return null;
  }
}

export function clearTicketSession(): void {
  try {
    localStorage.removeItem(TICKET_SESSION_KEY);
  } catch {
    // ignore
  }
}
