// XML은 작업 복구 키에 저장하지 않는다. 재시도 시 같은 탭에서 고른 File인지도 확인한다.
export function bindPremiereUpload(pending, { ownerId, operationKey, retry, file, premiere, durationSeconds }) {
  if (retry) {
    return pending?.ownerId === ownerId && pending.operationKey === operationKey && pending.audio.has(file)
      ? pending : null;
  }
  if (!premiere) return null;
  return { ownerId, operationKey, selection: premiere, durationSeconds, audio: new WeakSet([file]) };
}
