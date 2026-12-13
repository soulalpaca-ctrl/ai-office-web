/* AI 비서실 대시보드 설정 — 이 파일 한 곳만 고치면 됩니다.
 *
 * RELAY_URL        : Render에 올린 릴레이 주소 (끝에 / 없이)
 * GOOGLE_CLIENT_ID : Google Cloud OAuth 클라이언트 ID (웹 애플리케이션)
 *
 * GOOGLE_CLIENT_ID가 비어 있으면 Google 버튼 대신 패스프레이즈 입력창이 나옵니다.
 * 나중에 Google Cloud 제한이 풀려 값을 넣으면, 다시 배포할 때 자동으로 Google 버튼으로 바뀝니다.
 *
 * 비밀값(RELAY_SHARED_KEY, ACCESS_PASSPHRASE)은 절대 여기에 넣지 않습니다. 이 파일은 공개됩니다.
 */
window.AI_OFFICE_CONFIG = {
  RELAY_URL: "https://ai-office-relay-3riu.onrender.com",
  GOOGLE_CLIENT_ID: ""
};
