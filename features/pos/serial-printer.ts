"use client";

import { terminalDb } from "./terminal-db";

type PortInfo = { usbVendorId?: number; usbProductId?: number };
type SerialPort = {
  getInfo(): PortInfo;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable: WritableStream<Uint8Array> | null;
};
type Serial = { getPorts(): Promise<SerialPort[]>; requestPort(): Promise<SerialPort> };

function webSerial() {
  return (navigator as Navigator & { serial?: Serial }).serial;
}

export async function choosePrinter(scope: string) {
  const serial = webSerial();
  if (!serial) return undefined;
  const port = await serial.requestPort();
  await terminalDb.printers.put({ scope, ...port.getInfo() }).catch(() => {});
  return port;
}

export async function previousPrinter(scope: string) {
  const serial = webSerial();
  if (!serial) return undefined;
  const [ports, preferred] = await Promise.all([
    serial.getPorts(),
    terminalDb.printers.get(scope).catch(() => undefined),
  ]);
  if (!preferred) return undefined;
  const matches = ports.filter((port) => {
    const info = port.getInfo();
    return (
      info.usbVendorId === preferred.usbVendorId && info.usbProductId === preferred.usbProductId
    );
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export async function sendToPrinter(port: SerialPort, bytes: Uint8Array) {
  await port.open({ baudRate: 9600 });
  try {
    const writer = port.writable?.getWriter();
    if (!writer) throw new Error("Printer is not writable");
    try {
      await writer.write(bytes);
    } finally {
      writer.releaseLock();
    }
  } finally {
    await port.close();
  }
}
