export function getLogRoomStub(env: Env, payrollId: number): DurableObjectStub {
  const id = env.LOG_ROOM.idFromName(`payroll-${payrollId}`);
  return env.LOG_ROOM.get(id);
}

export interface LiveLogMessage {
  level: "info" | "warning" | "error" | "success";
  message: string;
  action?: "finished";
}

export async function broadcastLiveLog(env: Env, payrollId: number, message: LiveLogMessage): Promise<void> {
  const stub = getLogRoomStub(env, payrollId);
  await stub.fetch("https://log-room/broadcast", {
    method: "POST",
    body: JSON.stringify(message),
  });
}
