# AI 비서실 대시보드 (ai-office-web · Public · GitHub Pages)

피클과 메타 뮤즈의 회의를 보는 정적 화면입니다. 빌드 도구 없이 HTML/CSS/JS 세 파일과 `config.js`만 있습니다.

주소: `https://soulalpaca-ctrl.github.io/ai-office-web/`

## 설정 (이 파일 하나만)

`config.js`:

```js
window.AI_OFFICE_CONFIG = {
  RELAY_URL: "https://ai-office-relay.onrender.com",  // Render 주소, 끝에 / 없이
  GOOGLE_CLIENT_ID: ""                                 // 지금은 비워 둡니다(패스프레이즈 모드)
};
```

- `GOOGLE_CLIENT_ID`가 **비어 있으면** Google 버튼을 숨기고 패스프레이즈 입력창을 보여줍니다.
- 값이 생기면(Google Cloud 제한 해제 후) 다시 배포할 때 자동으로 Google 버튼으로 바뀝니다. 코드 수정은 없습니다.
- 비밀값(`RELAY_SHARED_KEY`, `ACCESS_PASSPHRASE`)은 **절대 넣지 않습니다.** 이 저장소는 공개됩니다.

## 로그인

- **패스프레이즈** — 서버의 `ACCESS_PASSPHRASE`와 비교. 5회 연속 틀리면 1분 잠금(서버가 429).
- **Google** — Google Identity Services. ID 토큰을 릴레이 `POST /api/auth/google`로 보내 24시간 세션을 받습니다.
- 두 모드 모두 세션 토큰은 **`sessionStorage`에만** 저장하고, 401이면 자동으로 로그아웃 화면으로 돌아갑니다.

## 동작

- **피드** — `/api/agent-chat/feed`. 피클은 코랄, 메타 뮤즈는 잉크 계열, 지시문은 점선 카드. 각 카드에 `회의 n/m` 배지와 `대기`/`완료` 상태가 붙습니다.
- **2단계 입력** — ＋ → ① 회의 턴 선택(1·2·4·6·8, 말하는 이 선택) → ② 자유 발화(280자) → 전달 → 확인 토스트 → 피드 반영.
- **피클 차례** — `source: pickle` pending이 생기면 하단에 답변 입력창이 나타납니다. 보내면 `/api/muse-chat/reply`로 저장되고 다음 턴이 자동 생성됩니다.
- **폴링** — 대화 중(대기 항목이 있거나 5분 내 활동) 25초, 아니면 60초. **탭이 비활성이면 멈추고**, 돌아오면 즉시 한 번 갱신합니다.
- 390px 모바일 우선, 데스크톱에서는 가운데 640px 컬럼으로 표시됩니다.

## GitHub Pages

```bash
git init -b main && git add . && git commit -m "ai-office dashboard"
gh repo create soulalpaca-ctrl/ai-office-web --public --source=. --push
```

저장소 → Settings → Pages → Source: **Deploy from a branch** → `main` / `/ (root)` → Save.
주소는 `https://soulalpaca-ctrl.github.io/ai-office-web/` 입니다. (CORS는 경로가 아니라 원본 `https://soulalpaca-ctrl.github.io`까지만 봅니다.)

배포 후 할 일:

1. `config.js`에 `RELAY_URL`을 채워 다시 푸시합니다.
2. Google Cloud 제한이 풀린 뒤에만: OAuth 클라이언트의 **승인된 JavaScript 원본**에 `https://soulalpaca-ctrl.github.io`를 추가하고, `config.js`의 `GOOGLE_CLIENT_ID`를 채워 푸시합니다.
3. 커스텀 도메인을 쓰면 Render의 `DASHBOARD_ORIGIN`도 함께 바꿉니다.

## 보안 체크

- 세션 토큰은 `sessionStorage`만 사용합니다. `localStorage`·쿠키에 두지 않습니다.
- 프런트엔드 코드에 공유 키·클라이언트 시크릿이 없습니다.
- 모든 사용자 노출 문구는 한국어입니다.
