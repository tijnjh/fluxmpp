// SPDX-License-Identifier: AGPL-3.0-or-later

// xmppcord: from xmppcord src/lib/omemo.ts, with the store of one account passed in.
// omemo 0.3 (eu.siacs.conversations.axolotl), the version conversations, dino, gajim, monal
// and cheogram all speak. see https://xmpp.org/extensions/attic/xep-0384-0.3.0.html

import { buffer, concat, fromBase64, fromBinaryString, toBase64, toHex } from "@app/xmpp/Bytes";
import type { Kv } from "@app/xmpp/Kv";
import {
  KeyHelper,
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
} from "@privacyresearch/libsignal-protocol-typescript";
import type { KeyPairType, StorageType } from "@privacyresearch/libsignal-protocol-typescript";
import { xml } from "@xmpp/client";
import type { Element } from "@xmpp/xml";

export const OMEMO_NS = "eu.siacs.conversations.axolotl";
export const DEVICELIST_NODE = `${OMEMO_NS}.devicelist`;
const BUNDLE_NODE = `${OMEMO_NS}.bundles:`;
const PUBSUB = "http://jabber.org/protocol/pubsub";
const PREKEY_COUNT = 100;

export interface Transport {
  me: () => string;
  request: (iq: Element) => Promise<Element>;
}

export interface DeviceIdentity {
  jid: string;
  device: number;
  fingerprint: string;
  own: boolean;
}

/** signal's storage, in the store of the account. blind trust before verification: every key is trusted */
function signalStore(kv: Kv): StorageType {
  return {
    getIdentityKeyPair: () => kv.get<KeyPairType>("omemo:identity"),
    getLocalRegistrationId: () => kv.get<number>("omemo:device"),
    isTrustedIdentity: () => Promise.resolve(true),
    async saveIdentity(address, key) {
      const previous = await kv.get<ArrayBuffer>(`omemo:identity:${address}`);
      await kv.set(`omemo:identity:${address}`, key);
      return previous !== undefined && toHex(new Uint8Array(previous)) !== toHex(new Uint8Array(key));
    },
    loadPreKey: (id) => kv.get<KeyPairType>(`omemo:prekey:${id}`),
    storePreKey: (id, pair) => kv.set(`omemo:prekey:${id}`, pair),
    removePreKey: (id) => kv.delete(`omemo:prekey:${id}`),
    loadSignedPreKey: (id) => kv.get<KeyPairType>(`omemo:signed:${id}`),
    storeSignedPreKey: (id, pair) => kv.set(`omemo:signed:${id}`, pair),
    removeSignedPreKey: (id) => kv.delete(`omemo:signed:${id}`),
    loadSession: (address) => kv.get<string>(`omemo:session:${address}`),
    storeSession: (address, record) => kv.set(`omemo:session:${address}`, record),
  };
}

interface Keys {
  device: number;
  identity: KeyPairType;
  signed: { id: number; pub: ArrayBuffer; signature: ArrayBuffer };
  prekeys: Array<{ id: number; pub: ArrayBuffer }>;
}

export function fingerprint(key: ArrayBuffer) {
  // the leading 0x05 only says the key is on curve25519
  const hex = toHex(new Uint8Array(key).slice(1));
  return hex.match(/.{8}/g)?.join(" ") ?? hex;
}

function pubsubPublish(node: string, item: Element) {
  return xml(
    "iq",
    { type: "set" },
    xml(
      "pubsub",
      { xmlns: PUBSUB },
      xml("publish", { node }, xml("item", { id: "current" }, item)),
      xml(
        "publish-options",
        {},
        xml(
          "x",
          { xmlns: "jabber:x:data", type: "submit" },
          xml(
            "field",
            { var: "FORM_TYPE", type: "hidden" },
            xml("value", {}, "http://jabber.org/protocol/pubsub#publish-options"),
          ),
          xml("field", { var: "pubsub#access_model" }, xml("value", {}, "open")),
        ),
      ),
    ),
  );
}

function pubsubItems(to: string, node: string) {
  return xml(
    "iq",
    { type: "get", to },
    xml("pubsub", { xmlns: PUBSUB }, xml("items", { node, max_items: 1 })),
  );
}

export function parseDeviceList(list: Element | undefined) {
  return (list?.getChildren("device") ?? [])
    .map((device) => Number(device.attrs.id))
    .filter((id) => Number.isInteger(id) && id > 0);
}

async function aesGcm(
  mode: "encrypt" | "decrypt",
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
) {
  const cryptoKey = await crypto.subtle.importKey("raw", buffer(key), "AES-GCM", false, [mode]);
  const params = { name: "AES-GCM", iv: buffer(iv) };
  return new Uint8Array(
    mode === "encrypt"
      ? await crypto.subtle.encrypt(params, cryptoKey, buffer(data))
      : await crypto.subtle.decrypt(params, cryptoKey, buffer(data)),
  );
}

export class Omemo {
  private devices = new Map<string, Array<number>>();
  private keys: Keys | undefined;
  private readonly store: StorageType;

  constructor(
    private transport: Transport,
    private kv: Kv,
  ) {
    this.store = signalStore(kv);
  }

  get device() {
    return this.keys?.device;
  }

  /** makes our keys on the first run, and makes sure our device and bundle are published */
  async start() {
    this.keys = (await this.kv.get<Keys>("omemo:keys")) ?? (await this.generate());
    await this.publishBundle();
    const own = await this.fetchDevices(this.transport.me());
    if (!own.includes(this.keys.device)) {
      await this.publishDevices([...own, this.keys.device]);
    }
  }

  private async generate(): Promise<Keys> {
    const device = (crypto.getRandomValues(new Uint32Array(1))[0] ?? 1) % 0x7f_ff_ff_ff || 1;
    const identity = await KeyHelper.generateIdentityKeyPair();
    const signed = await KeyHelper.generateSignedPreKey(identity, 1);
    await this.kv.set("omemo:identity", identity);
    await this.kv.set("omemo:device", device);
    await this.store.storeSignedPreKey(1, signed.keyPair);
    const prekeys = [];
    for (let id = 1; id <= PREKEY_COUNT; id++) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time keeps the ui thread free
      const prekey = await KeyHelper.generatePreKey(id);
      // oxlint-disable-next-line no-await-in-loop
      await this.store.storePreKey(id, prekey.keyPair);
      prekeys.push({ id, pub: prekey.keyPair.pubKey });
    }
    const keys: Keys = {
      device,
      identity,
      signed: { id: 1, pub: signed.keyPair.pubKey, signature: signed.signature },
      prekeys,
    };
    await this.kv.set("omemo:keys", keys);
    return keys;
  }

  private async publishBundle() {
    const keys = this.keys;
    if (!keys) {
      return;
    }
    await this.transport.request(
      pubsubPublish(
        `${BUNDLE_NODE}${keys.device}`,
        xml(
          "bundle",
          { xmlns: OMEMO_NS },
          xml("signedPreKeyPublic", { signedPreKeyId: keys.signed.id }, toBase64(keys.signed.pub)),
          xml("signedPreKeySignature", {}, toBase64(keys.signed.signature)),
          xml("identityKey", {}, toBase64(keys.identity.pubKey)),
          xml(
            "prekeys",
            {},
            keys.prekeys.map((prekey) =>
              xml("preKeyPublic", { preKeyId: prekey.id }, toBase64(prekey.pub)),
            ),
          ),
        ),
      ),
    );
  }

  private async publishDevices(ids: Array<number>) {
    await this.transport.request(
      pubsubPublish(
        DEVICELIST_NODE,
        xml(
          "list",
          { xmlns: OMEMO_NS },
          ids.map((id) => xml("device", { id })),
        ),
      ),
    );
    this.devices.set(this.transport.me(), ids);
  }

  /** a devicelist that arrived as a pep notification */
  async onDeviceList(jid: string, ids: Array<number>) {
    this.devices.set(jid, ids);
    await this.kv.set(`omemo:devices:${jid}`, ids);
    // another client of ours replaced the list without us in it
    if (jid === this.transport.me() && this.keys && !ids.includes(this.keys.device)) {
      await this.publishDevices([...ids, this.keys.device]);
    }
  }

  async fetchDevices(jid: string) {
    try {
      const result = await this.transport.request(pubsubItems(jid, DEVICELIST_NODE));
      const list = result
        .getChild("pubsub", PUBSUB)
        ?.getChild("items")
        ?.getChild("item")
        ?.getChild("list", OMEMO_NS);
      const ids = parseDeviceList(list);
      this.devices.set(jid, ids);
      await this.kv.set(`omemo:devices:${jid}`, ids);
      return ids;
    } catch {
      return [];
    }
  }

  async devicesOf(jid: string) {
    const known = this.devices.get(jid) ?? (await this.kv.get<Array<number>>(`omemo:devices:${jid}`));
    return known?.length ? known : this.fetchDevices(jid);
  }

  async supports(jid: string) {
    return (await this.devicesOf(jid)).length > 0;
  }

  private async startSession(jid: string, device: number) {
    const result = await this.transport.request(pubsubItems(jid, `${BUNDLE_NODE}${device}`));
    const bundle = result
      .getChild("pubsub", PUBSUB)
      ?.getChild("items")
      ?.getChild("item")
      ?.getChild("bundle", OMEMO_NS);
    const signed = bundle?.getChild("signedPreKeyPublic");
    const prekeys = bundle?.getChild("prekeys")?.getChildren("preKeyPublic") ?? [];
    const prekey = prekeys[Math.floor(Math.random() * prekeys.length)];
    const identity = bundle?.getChildText("identityKey");
    const signature = bundle?.getChildText("signedPreKeySignature");
    if (!signed || !prekey || !identity || !signature) {
      throw new Error("incomplete bundle");
    }

    await new SessionBuilder(this.store, new SignalProtocolAddress(jid, device)).processPreKey({
      registrationId: device,
      identityKey: buffer(fromBase64(identity)),
      signedPreKey: {
        keyId: Number(signed.attrs.signedPreKeyId),
        publicKey: buffer(fromBase64(signed.getText())),
        signature: buffer(fromBase64(signature)),
      },
      preKey: {
        keyId: Number(prekey.attrs.preKeyId),
        publicKey: buffer(fromBase64(prekey.getText())),
      },
    });
  }

  /** an <encrypted> element for every device of `recipients` and of us, and its body fallback */
  async encrypt(recipients: Array<string>, text: string) {
    const keys = this.keys;
    if (!keys) {
      throw new Error("omemo is not ready");
    }

    const key = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await aesGcm("encrypt", key, iv, new TextEncoder().encode(text));
    const payload = sealed.slice(0, -16);
    const material = concat(key, sealed.slice(-16));

    const me = this.transport.me();
    const targets: Array<[string, number]> = [];
    for (const jid of new Set([...recipients, me])) {
      // oxlint-disable-next-line no-await-in-loop -- few recipients, and their bundles may need fetching
      for (const device of await this.devicesOf(jid)) {
        if (jid !== me || device !== keys.device) {
          targets.push([jid, device]);
        }
      }
    }

    const headers = await Promise.all(
      targets.map(async ([jid, device]) => {
        const address = new SignalProtocolAddress(jid, device);
        try {
          if (!(await this.store.loadSession(address.toString()))) {
            await this.startSession(jid, device);
          }
          const result = await new SessionCipher(this.store, address).encrypt(buffer(material));
          return xml(
            "key",
            { rid: device, prekey: result.type === 3 ? "true" : undefined },
            toBase64(fromBinaryString(result.body ?? "")),
          );
        } catch {
          // a device without a usable bundle cant read this message, the others still can
          return null;
        }
      }),
    );

    const usable = headers.filter((header) => header !== null);
    if (!usable.some((header) => targets[headers.indexOf(header)]?.[0] !== me)) {
      throw new Error(
        recipients.length > 1
          ? "nobody else here has an omemo device"
          : "none of their devices could be reached",
      );
    }

    return xml(
      "encrypted",
      { xmlns: OMEMO_NS },
      xml("header", { sid: keys.device }, ...usable, xml("iv", {}, toBase64(iv))),
      xml("payload", {}, toBase64(payload)),
    );
  }

  /** the text in an <encrypted> element, or null when it holds no text for us */
  async decrypt(from: string, encrypted: Element) {
    const keys = this.keys;
    if (!keys) {
      throw new Error("omemo is not ready");
    }
    const header = encrypted.getChild("header");
    const sid = Number(header?.attrs.sid);
    const ours = header?.getChildren("key").find((key) => Number(key.attrs.rid) === keys.device);
    if (!header || !ours) {
      throw new Error("this message was not encrypted for this device");
    }

    const cipher = new SessionCipher(this.store, new SignalProtocolAddress(from, sid));
    const data = buffer(fromBase64(ours.getText()));
    const prekey = ours.attrs.prekey === "true" || ours.attrs.prekey === "1";
    const material = new Uint8Array(
      prekey
        ? await cipher.decryptPreKeyWhisperMessage(data, "binary")
        : await cipher.decryptWhisperMessage(data, "binary"),
    );
    if (prekey) {
      void this.replenish();
    }

    const payloadText = encrypted.getChildText("payload");
    if (!payloadText) {
      return null;
    }
    const iv = fromBase64(header.getChildText("iv") ?? "");
    let payload = fromBase64(payloadText);
    let key = material;
    // newer clients send key || tag, the oldest ones put the tag after the payload
    if (material.length >= 32) {
      key = material.slice(0, 16);
      payload = concat(payload, material.slice(16, 32));
    }
    return new TextDecoder().decode(await aesGcm("decrypt", key, iv, payload));
  }

  /** a used prekey is gone from our store; republish the bundle without it and with a new one */
  private async replenish() {
    const keys = this.keys;
    if (!keys) {
      return;
    }
    const left = [];
    for (const prekey of keys.prekeys) {
      // oxlint-disable-next-line no-await-in-loop
      if (await this.store.loadPreKey(prekey.id)) {
        left.push(prekey);
      }
    }
    let next = Math.max(0, ...keys.prekeys.map((prekey) => prekey.id)) + 1;
    while (left.length < PREKEY_COUNT) {
      // oxlint-disable-next-line no-await-in-loop
      const prekey = await KeyHelper.generatePreKey(next);
      // oxlint-disable-next-line no-await-in-loop
      await this.store.storePreKey(next, prekey.keyPair);
      left.push({ id: next, pub: prekey.keyPair.pubKey });
      next++;
    }
    keys.prekeys = left;
    await this.kv.set("omemo:keys", keys);
    await this.publishBundle();
  }

  /** the fingerprints of every device we have talked to in a chat, and of ours */
  async identities(jids: Array<string>): Promise<Array<DeviceIdentity>> {
    const keys = this.keys;
    if (!keys) {
      return [];
    }
    const me = this.transport.me();
    const out: Array<DeviceIdentity> = [
      { jid: me, device: keys.device, fingerprint: fingerprint(keys.identity.pubKey), own: true },
    ];
    for (const jid of new Set([...jids, me])) {
      // oxlint-disable-next-line no-await-in-loop
      for (const device of await this.devicesOf(jid)) {
        if (jid === me && device === keys.device) {
          continue;
        }
        // oxlint-disable-next-line no-await-in-loop
        const key = await this.kv.get<ArrayBuffer>(`omemo:identity:${jid}.${device}`);
        out.push({ jid, device, fingerprint: key ? fingerprint(key) : "", own: false });
      }
    }
    return out;
  }
}
