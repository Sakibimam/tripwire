import { isAddress, parseEther, type Hex } from "viem";
import { addr, diana } from "./chain";

export type Backup = {
  chainId: number; owner: Hex; registry: Hex; vault?: Hex; pqSeed: Hex;
  capNormal: string; capDrill: string; period: string; initialDeposit: string;
};
const MAX = (1n << 256n) - 1n;
export function amount(text: string): bigint {
  if (!/^\d+(\.\d{1,18})?$/.test(text)) throw new Error("Enter a positive QOR amount with at most 18 decimal places.");
  const value = parseEther(text);
  if (value <= 0n || value > MAX) throw new Error("QOR amounts must be positive and fit uint256.");
  return value;
}
export function configuration(normal: string, drill: string, days: string, deposit: string) {
  const capNormal = amount(normal), capDrill = amount(drill), initialDeposit = amount(deposit);
  if (capDrill > capNormal) throw new Error("Level 1 cap must not exceed the level 0 cap.");
  if (!/^\d+(\.\d+)?$/.test(days)) throw new Error("Period must be a positive number of days.");
  const seconds = Number(days) * 86400;
  if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error("Period must be positive and resolve to whole seconds.");
  return { capNormal, capDrill, initialDeposit, period: BigInt(seconds) };
}
export function parseBackup(value: unknown, owner: Hex): Backup {
  if (!value || typeof value !== "object") throw new Error("Invalid backup JSON.");
  const b = value as Backup;
  if (b.chainId !== diana.id || typeof b.registry !== "string" || b.registry.toLowerCase() !== addr.registry.toLowerCase()) throw new Error("Backup must use Diana's canonical registry.");
  if (typeof b.owner !== "string" || !isAddress(b.owner) || b.owner.toLowerCase() !== owner.toLowerCase()) throw new Error("Backup owner does not match the connected account.");
  if (b.vault !== undefined && !isAddress(b.vault)) throw new Error("Invalid vault address.");
  if (typeof b.pqSeed !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(b.pqSeed)) throw new Error("Backup needs a 32-byte ML-DSA-87 seed.");
  amount(b.capNormal); amount(b.capDrill); amount(b.initialDeposit);
  if (amount(b.capDrill) > amount(b.capNormal) || !/^\d+$/.test(b.period) || BigInt(b.period) <= 0n || BigInt(b.period) > MAX) throw new Error("Invalid backup caps or period.");
  return b;
}
