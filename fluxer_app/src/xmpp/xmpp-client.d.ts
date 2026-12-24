// SPDX-License-Identifier: AGPL-3.0-or-later
// fluxmpp: from src/xmpp.d.ts of the earlier client. // xmpp.js ships no types. this covers the part of its api that the app uses

declare module "@xmpp/xml" {
  export class Element {
    name: string;
    attrs: Record<string, string | undefined>;
    children: Array<Element | string>;
    parent: Element | null;
    constructor(name: string, attrs?: Record<string, string | undefined>);
    getChild(name: string, xmlns?: string): Element | undefined;
    getChildren(name: string, xmlns?: string): Array<Element>;
    getChildElements(): Array<Element>;
    getChildText(name: string, xmlns?: string): string | null;
    getText(): string;
    is(name: string, xmlns?: string): boolean;
    getNS(): string | undefined;
    append(...children: Array<Element | string>): this;
    toString(): string;
  }

  type Child = Element | string | null | undefined | false;
  export default function xml(
    name: string,
    attrs?: Record<string, string | number | undefined> | null,
    ...children: Array<Child | Array<Child>>
  ): Element;
}

declare module "@xmpp/client" {
  import type { Element } from "@xmpp/xml";
  import xml from "@xmpp/xml";

  export { xml };

  export interface JID {
    local: string;
    domain: string;
    resource: string;
    bare(): JID;
    toString(): string;
  }

  export function jid(value: string): JID;

  export interface Client {
    jid: JID | null;
    status: string;
    readonly socket: unknown;
    start(): Promise<JID>;
    stop(): Promise<void>;
    disconnect(): Promise<void>;
    streamManagement: { on(event: "resumed", listener: () => void): void };
    send(element: Element): Promise<void>;
    on(event: "stanza", listener: (stanza: Element) => void): void;
    on(event: "online", listener: (address: JID) => void): void;
    on(event: "offline" | "disconnect" | "connecting" | "opening", listener: () => void): void;
    on(event: "error", listener: (error: Error & { condition?: string }) => void): void;
    on(event: "status", listener: (status: string) => void): void;
    iqCaller: {
      request(element: Element, timeout?: number): Promise<Element>;
    };
    iqCallee: {
      get(
        xmlns: string,
        name: string,
        handler: (context: {
          stanza: Element;
          from: JID | null;
        }) => Element | Record<string, never>,
      ): void;
      set(
        xmlns: string,
        name: string,
        handler: (context: {
          stanza: Element;
          from: JID | null;
        }) => Element | Record<string, never>,
      ): void;
    };
    reconnect: { stop(): void; delay: number };
  }

  export function client(options: {
    service: string;
    domain: string;
    username: string;
    password: string;
    resource?: string;
  }): Client;
}
