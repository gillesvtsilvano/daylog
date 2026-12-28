import { describe, expect, it } from "vitest";
import {
  WELCOME_STEPS,
  buildDemoPermissionsSnapshot,
  findStepIndexForPermission,
  formatShortcutLabel,
  getPermissionStatusMeta,
  isPermissionReady,
  summarizePermissions,
} from "./onboarding";
import type { SystemPermissionsSnapshot } from "../types";

describe("welcome onboarding and permissions helpers", () => {
  it("defines the streamlined 3-step walkthrough and maps permissions to step 3", () => {
    expect(WELCOME_STEPS.map((s) => s.id)).toEqual(["intro", "shortcuts", "permissions"]);
    expect(findStepIndexForPermission("storage")).toBe(2);
    expect(findStepIndexForPermission("shortcuts")).toBe(2);
    expect(findStepIndexForPermission("screen_recording")).toBe(2);
    expect(findStepIndexForPermission("apps_discovery")).toBe(2);
    expect(findStepIndexForPermission("full_disk_access")).toBe(2);
  });

  it("computes permission readiness and summary counts accurately", () => {
    const snapshot: SystemPermissionsSnapshot = {
      ...buildDemoPermissionsSnapshot("/tmp/Daylog"),
      storage: {
        id: "storage",
        state: "granted",
        detail: "ok",
        canRequest: false,
        canOpenSettings: false,
        requiresRestart: false,
      },
      shortcuts: {
        id: "shortcuts",
        state: "granted",
        detail: "ok",
        canRequest: false,
        canOpenSettings: false,
        requiresRestart: false,
      },
      screenRecording: {
        id: "screen_recording",
        state: "denied",
        detail: "needs permission",
        canRequest: true,
        canOpenSettings: true,
        requiresRestart: true,
      },
      appsDiscovery: {
        id: "apps_discovery",
        state: "not_required",
        detail: "ok",
        canRequest: false,
        canOpenSettings: false,
        requiresRestart: false,
      },
      fullDiskAccess: {
        id: "full_disk_access",
        state: "not_determined",
        detail: "check",
        canRequest: false,
        canOpenSettings: true,
        requiresRestart: true,
      },
    };

    expect(isPermissionReady("granted")).toBe(true);
    expect(isPermissionReady("not_required")).toBe(true);
    expect(isPermissionReady("denied")).toBe(false);
    expect(isPermissionReady("not_determined")).toBe(false);

    const summary = summarizePermissions(snapshot);
    expect(summary.totalCount).toBe(5);
    expect(summary.readyCount).toBe(3);
    expect(summary.allReady).toBe(false);
    expect(summary.pendingIds).toEqual(["screen_recording", "full_disk_access"]);
  });

  it("formats global shortcuts cleanly per operating system", () => {
    expect(formatShortcutLabel("CmdOrCtrl+Shift+M", "macos")).toBe("⌘⇧M");
    expect(formatShortcutLabel("CmdOrCtrl+Shift+D", "macos")).toBe("⌘⇧D");
    expect(formatShortcutLabel("CmdOrCtrl+Shift+S", "windows")).toBe("Ctrl+Shift+S");
    expect(formatShortcutLabel("CmdOrCtrl+Shift+M", "linux")).toBe("Ctrl+Shift+M");
  });

  it("provides Portuguese labels and tones for all permission states", () => {
    expect(getPermissionStatusMeta("granted")).toEqual({ label: "Concedida", tone: "ok" });
    expect(getPermissionStatusMeta("not_required")).toEqual({ label: "Pronta", tone: "ok" });
    expect(getPermissionStatusMeta("denied")).toEqual({ label: "Pendente", tone: "warn" });
    expect(getPermissionStatusMeta("not_determined")).toEqual({ label: "Verificar", tone: "warn" });
    expect(getPermissionStatusMeta("unavailable")).toEqual({ label: "Indisponível", tone: "muted" });
  });
});
