import { formatEther, isAddress, parseEther, type Hex } from "viem";
import { addr, diana } from "./chain";

export type VaultRecord = {
  chainId: number; owner: Hex; registry: Hex; vault?: Hex; pqSeed?: Hex; pqKeyHash?: Hex;
  capNormal: string; capDrill: string; period: string; initialDeposit: string;
};
export type Backup = VaultRecord & { pqSeed: Hex };
export function metadata(b: VaultRecord): Omit<VaultRecord, "pqSeed"> {
  return { chainId: b.chainId, owner: b.owner, registry: b.registry, vault: b.vault, pqKeyHash: b.pqKeyHash,
    capNormal: b.capNormal, capDrill: b.capDrill, period: b.period, initialDeposit: b.initialDeposit };
}
const MAX = (1n << 256n) - 1n;
export function amount(text: string, allowZero = false): bigint {
  if (!/^\d+(\.\d{1,18})?$/.test(text)) throw new Error(allowZero ? "Enter a non-negative QOR deposit with at most 18 decimal places." : "Enter a positive QOR amount with at most 18 decimal places.");
  const value = parseEther(text);
  if (value < 0n || (!allowZero && value === 0n) || value > MAX) throw new Error(allowZero ? "Initial deposit must be non-negative and fit uint256." : "QOR amounts must be positive and fit uint256.");
  return value;
}
export function configuration(normal: string, days: string, deposit: string) {
  const capNormal = amount(normal), capDrill = capNormal, initialDeposit = amount(deposit, true);
  if (!/^\d+(\.\d+)?$/.test(days)) throw new Error("Period must be a positive number of days.");
  const seconds = Number(days) * 86400;
  if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error("Period must be positive and resolve to whole seconds.");
  return { capNormal, capDrill, initialDeposit, period: BigInt(seconds) };
}
export function exposure(normal: string, days: string): string {
  const { capNormal, period } = configuration(normal, days, "1");
  return `If the ordinary key leaks at level 0, a thief can take up to ${formatEther(2n * capNormal)} QOR in a burst across a period boundary (2 × cap), then up to ${formatEther(capNormal)} QOR per period (${period} seconds / ${days} days), limited by the vault balance. Windows reset on the first spend after expiry; they are not rolling limits. If unnoticed, losses can continue each period.`;
}
export function parseMetadata(value: unknown, owner: Hex): VaultRecord {
  if (!value || typeof value !== "object") throw new Error("Invalid backup JSON.");
  const b = value as VaultRecord;
  if (b.chainId !== diana.id || typeof b.registry !== "string" || b.registry.toLowerCase() !== addr.registry.toLowerCase()) throw new Error("Backup must use Diana's canonical registry.");
  if (typeof b.owner !== "string" || !isAddress(b.owner) || b.owner.toLowerCase() !== owner.toLowerCase()) throw new Error("Backup owner does not match the connected account.");
  if (b.vault !== undefined && !isAddress(b.vault)) throw new Error("Invalid vault address.");
  if (b.pqKeyHash !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(b.pqKeyHash)) throw new Error("Invalid recorded post-quantum key hash.");
  amount(b.capNormal); amount(b.capDrill); amount(b.initialDeposit, true);
  if (amount(b.capDrill) > amount(b.capNormal) || !/^\d+$/.test(b.period) || BigInt(b.period) <= 0n || BigInt(b.period) > MAX) throw new Error("Invalid backup caps or period.");
  return metadata(b);
}
export function parseBackup(value: unknown, owner: Hex): Backup {
  const b = parseMetadata(value, owner);
  const seed = (value as VaultRecord).pqSeed;
  if (typeof seed !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(seed)) throw new Error("Backup needs a 32-byte ML-DSA-87 seed.");
  return { ...b, pqSeed: seed };
}
