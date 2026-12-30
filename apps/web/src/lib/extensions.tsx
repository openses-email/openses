import type { ComponentType } from "react";
import type { Account } from "@/lib/types";

/**
 * Extension points of the dashboard. Without an add-on every one of them is empty and the
 * dashboard is complete: one team, every feature on.
 *
 * An add-on is a folder `src/addons/<name>` with an `index.tsx` whose default export is a
 * `WebExtension`. Add-ons are picked up at build time when they exist; nothing here needs one.
 */
export interface ConnectRoleProps {
  conn: { externalId?: string; cloudFormationUrl?: string | null; templateUrl?: string } | null | undefined;
  roleArn: string;
  setRoleArn: (value: string) => void;
  connect: () => void;
  checking: boolean;
  connected: boolean;
}

export interface WebExtension {
  /** Runs once before the app renders. */
  start?(): void;
  /** Whole pages outside the router, by exact path. */
  pages?: Record<string, ComponentType>;
  /** Replaces the sign-in page, for add-ons with their own way in. */
  LoginPage?: ComponentType<{ next?: string; mode?: "register"; error?: string }>;
  /** The "IAM role" way of connecting AWS in the setup wizard, offered when the API allows it. */
  ConnectRole?: ComponentType<ConnectRoleProps>;
  /** Wraps a "New …" click, so the add-on can step in before a feature is used. */
  useGate?(feature: string): (run: () => void) => () => void;
  /** A notice at the top of a feature's pages. */
  FeatureNotice?: ComponentType<{ feature: string }>;
  /** Cards at the bottom of the sidebar. */
  SidebarNotice?: ComponentType;
  /** Mounted once in the shell, for dialogs. */
  Overlay?: ComponentType;
  /** Extra tabs in Settings. `show` hides a tab from accounts it does not apply to. */
  settingsTabs?: { id: string; label: string; Component: ComponentType; show?: (account: Account | null) => boolean }[];
  /** Extra lines about going live, shown in the demo bar, on the last setup step and in the go-live guide. */
  goLiveNotes?: { bar: string; setup: string; step: string };
  /** Extra sections at the end of Settings › General. */
  SettingsGeneral?: ComponentType;
}

const found = import.meta.glob<{ default: WebExtension }>("../addons/*/index.tsx", { eager: true });

export const ext: WebExtension = Object.assign({}, ...Object.values(found).map((m) => m.default));

const pass = (run: () => void) => run;

/** `const gate = useGate("Broadcasts"); <Button onClick={gate(open)} />` */
export function useGate(feature: string): (run: () => void) => () => void {
  return ext.useGate ? ext.useGate(feature) : pass;
}

export function FeatureNotice({ feature }: { feature: string }) {
  const Notice = ext.FeatureNotice;
  return Notice ? <Notice feature={feature} /> : null;
}
