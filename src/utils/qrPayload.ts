export const MASARI_QR_PREFIX = 'masari-ticket:';

export function buildTicketQrPayload(ticketId: string): string {
  return `${MASARI_QR_PREFIX}${ticketId}`;
}

export function parseTicketQrPayload(raw: string): { ticketId: string } | { error: 'invalidQrFormat' } {
  if (typeof raw !== 'string' || !raw.startsWith(MASARI_QR_PREFIX)) {
    return { error: 'invalidQrFormat' };
  }
  const ticketId = raw.slice(MASARI_QR_PREFIX.length).trim();
  if (!ticketId) return { error: 'invalidQrFormat' };
  return { ticketId };
}
