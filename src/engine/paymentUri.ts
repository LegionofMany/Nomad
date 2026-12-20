/**
 * Reads what a payment QR code contains. Wallets show either a bare address or a link such as
 * "bitcoin:tb1q...?amount=0.001" or "ethereum:0xABC...@11155111". Only the address and a simple
 * amount are taken; anything else in the code is ignored.
 */
export type ScannedPayment = { address: string; amount?: string };

export function parsePaymentUri(raw: string): ScannedPayment | null {
  const text = (raw ?? "").trim();
  if (!text || text.length > 300) return null;

  const match = text.match(/^(bitcoin|ethereum):(.*)$/i);
  const body = match ? match[2] : text;
  const [pathPart, query = ""] = body.split("?", 2);
  // Ethereum links may carry "@chainId" or "/function" after the address.
  const address = pathPart.split(/[@/]/)[0].trim();
  if (!address || /\s/.test(address)) return null;

  let amount: string | undefined;
  for (const pair of query.split("&")) {
    const [key, value] = pair.split("=");
    if (key?.toLowerCase() === "amount" && value && /^\d+(\.\d+)?$/.test(value)) amount = value;
  }
  return amount ? { address, amount } : { address };
}
