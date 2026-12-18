import { execaDeps, processDeps } from "./deps.ts";
import { print } from "./printing.ts";
import { getState } from "./state.ts";
import { getMessageFromError, tryCatchAsync } from "./utils.ts";

const bell = "\u0007";

let pendingDingTimeout: ReturnType<typeof setTimeout> | null = null;

export function cancelDing() {
  if (pendingDingTimeout === null) return;
  clearTimeout(pendingDingTimeout);
  pendingDingTimeout = null;
}

export function armDing() {
  cancelDing();
  const { dingOnIdle, dingDelay } = getState().config;
  if (!dingOnIdle) return;

  pendingDingTimeout = setTimeout(() => {
    pendingDingTimeout = null;
    void ding();
  }, dingDelay);
  pendingDingTimeout.unref();
}

async function ding() {
  const dingCommand = getState().config.dingCommand;
  if (dingCommand === null) {
    processDeps.stdout.write(bell);
    return;
  }

  const dingResult = await tryCatchAsync(
    execaDeps.execa(dingCommand, { shell: true }),
  );
  if (dingResult.ok) return;

  print.error(getMessageFromError(dingResult.error));
}
