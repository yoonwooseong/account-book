// 사진 인식 방식 결정 (B-036). 불러오기 화면과 설정 요약이 같은 판단을 쓴다.

export function groqReady(ai) { return !!(ai.groq.apiKey && ai.groq.consentAt); }
export function claudeReady(ai) { return !!(ai.enabled && ai.apiKey && ai.consentAt); }

/**
 * 이번 사진을 어떤 방식으로 읽을지. 반환: 'groq' | 'claude' | 'local' | 'livetext'
 * 자동: Groq(키+동의+온라인) → Claude(키+동의+온라인) → 기기 안(지원 브라우저, 오프라인이면 받아 둔 경우만) → 라이브 텍스트
 */
export function pickMethod(ai, { online, localSupported, localDownloaded }) {
  const localOk = localSupported && (online || localDownloaded);
  if (ai.mode === 'groq' && groqReady(ai) && online) return 'groq';
  if (ai.mode === 'claude' && claudeReady(ai) && online) return 'claude';
  if (ai.mode === 'local') return localOk ? 'local' : 'livetext';
  if (ai.mode === 'auto') {
    if (online && groqReady(ai)) return 'groq';
    if (online && claudeReady(ai)) return 'claude';
  }
  return localOk ? 'local' : 'livetext';
}
