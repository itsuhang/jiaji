export type RecordMode = "record" | "upload";

let pendingMode: RecordMode | null = null;

/** 跳转到记录页之前设置要打开的模式（hash 路由不适合携带查询参数） */
export function setRecordIntent(mode: RecordMode): void {
  pendingMode = mode;
}

/** 记录页挂载时读取并清除意图 */
export function consumeRecordIntent(): RecordMode | null {
  const mode = pendingMode;
  pendingMode = null;
  return mode;
}
