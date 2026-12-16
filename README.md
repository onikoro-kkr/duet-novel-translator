<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="branding/nyan-signal-studio-wide-white.svg">
    <img src="branding/nyan-signal-studio-wide.svg" alt="Nyan☆Signal Studio" width="520">
  </picture>
</p>

**Nyan☆Signal Studio**에서 만든 Windows 프로그램 가운데 **Duet 소설 번역**의 저장소입니다. 세 프로그램은 서로 다른 별개의 프로그램으로, 저장소·설치 파일·업데이트가 모두 따로입니다.

| 프로그램 | 하는 일 | 저장소 |
|---|---|---|
| **Duet 소설 번역** | AI 초벌 번역 + 사람 교정, TXT·EPUB 내보내기 | **이 저장소** (아래 설명) |
| **Duet 만화 번역** (Comic Translator) | 만화 그림·스캔 PDF 글자 인식(오프라인) → 원본 옆에서 AI 번역 | [onikoro-kkr/duet-comic-translator](https://github.com/onikoro-kkr/duet-comic-translator) |
| **Duet 만화 리더** (Comic Reader) | ZIP·CBZ·RAR·CBR·7Z·PDF 만화를 압축 풀지 않고 바로 보기 | [onikoro-kkr/duet-comic-reader](https://github.com/onikoro-kkr/duet-comic-reader) |

---

# Duet — 소설 번역 작업실

AI가 초벌을, 사람이 완성을. TXT·PDF 소설을 문장 단위로 나눠 AI가 먼저 번역하고, 원문과 나란히 보며 다듬어 TXT·EPUB으로 내보내는 Windows 데스크톱 앱입니다.

## 주요 기능
- **TXT·PDF 불러오기** — 인코딩 자동 감지, 글자 선택이 되는 PDF는 오프라인으로 텍스트 추출(머리글·쪽번호·루비 제거, 일본어 세로쓰기 지원)
- **문장 분할** — 줄바꿈으로 끊긴 문장 잇기, 「」『』 대사는 한 문장으로
- **AI 초벌 번역** — Claude · Gemini · ChatGPT · OpenAI 호환 API(DeepSeek·OpenRouter·Ollama 등)
  - 사용 가능한 모델 목록 자동 확인, 같은 계열의 새 모델이 나오면 자동 전환
  - Gemini 요금제별 요청 한도(RPM·TPM·RPD) 선제 관리
  - 응답을 받는 대로 앞 문장부터 하나씩 표시 — 뒷문장을 기다리는 동안 앞 문장을 먼저 다듬을 수 있음 (전체 소요 시간은 같음)
  - 인터넷이 끊기면 받은 문장까지 저장하고, 연결이 돌아오면 남은 문장부터 자동으로 이어서 번역 (앱을 껐다 켜도 ‘이어서 번역’)
- **편집** — 원문/번역 나란히, Enter·Tab으로 다음 문장, 확정·수정·AI 초벌 상태 관리, 용어집·문체 지시
  - 문장 칸의 빈 곳을 누르면 번역 끝에 커서가 놓여 바로 수정
  - 문장 삭제(칸 오른쪽 위 ✕ · Alt+Delete), 되돌리기·다시 실행(Ctrl+Z · Ctrl+Y, 위쪽 ↶ ↷ 버튼) — 글자 수정·삭제·합치기·나누기·확정 모두
  - 일본어 원문 루비(후리가나) 표시 켜기/끄기 — 오프라인 사전(kuromoji)으로 한자 위에 읽는 법 표시
- **번역 기록** — 사용자가 고른 폴더에 `.duet` 파일로 실시간 자동 저장(손을 멈추면 바로, 계속 작업 중에도 몇 초마다), 다시 켜면 하던 작업 이어서
- **내보내기** — TXT, EPUB(장 제목으로 목차), 대조 TXT
- **화면 언어 12개** — 한국어, English, 日本語, 简体中文, 繁體中文, Español, Français, Deutsch, Português, Русский, Tiếng Việt, Bahasa Indonesia

## 설치 (사용자)
[Releases](../../releases)에서 `Duet-Setup-x.y.z.exe`(설치판) 또는 `Duet-Portable-x.y.z.exe`(포터블)를 받아 실행하세요.
서명되지 않은 앱이라 Windows 경고가 뜨면 **추가 정보 → 실행**을 누르면 됩니다.
1.1.0부터 설치판은 **자동 업데이트**됩니다. 새 버전이 나오면 백그라운드에서 받아 두고 ‘다시 시작해서 업데이트’를 물어보며, 누르지 않으면 앱을 끌 때 설치됩니다. 포터블판은 새 버전 알림과 다운로드 링크만 보여 줍니다.
API 키 받는 법은 앱의 설정 화면에 있는 가이드를 참고하세요.

## 개발
```bash
npm install
npm run vendor   # Anthropic SDK 번들, pdf.js·kuromoji(루비 사전) 복사, 화면 언어 파일 생성
npm start        # 개발 모드 실행
npm run dist     # Windows 설치판·포터블 exe 만들기 (dist/, 업로드 안 함)
npm run release  # 빌드 + GitHub Releases에 초안(draft)으로 업로드 (GH_TOKEN 필요)
```

### 새 버전 배포 (자동 업데이트)
1. `package.json`의 `version`을 올립니다 (버그 수정 1.1.1, 새 기능 1.2.0).
2. 셋 중 하나로 GitHub Releases에 올립니다.
   - **GitHub에서 빌드 (추천):** 버전을 올린 커밋을 main에 넣고 `v1.2.0` 같은 태그를 push하거나, GitHub의 Actions 탭 → Release → **Run workflow** → GitHub Actions(`.github/workflows/release.yml`)가 Windows에서 빌드해 Releases에 올리고 **자동으로 공개(Publish)** 합니다. 파일이 하나라도 빠지면 공개하지 않고 초안으로 남깁니다. 이미 공개된 버전 번호로는 다시 배포되지 않으니 버전을 꼭 올리세요.
   - **내 PC에서 자동:** `repo` 권한(또는 이 저장소의 Contents 쓰기 권한)이 있는 GitHub 토큰을 `GH_TOKEN` 환경 변수로 설정하고 `npm run release` → Releases에 생긴 초안을 확인하고 **Publish**.
   - **수동:** `npm run dist` → `v1.2.0` 같은 태그로 릴리스를 만들고 `dist/`의 `Duet-Setup-x.y.z.exe`, `Duet-Setup-x.y.z.exe.blockmap`, `Duet-Portable-x.y.z.exe`, **`latest.yml`**을 올립니다.
3. 앱은 **공개(Publish)된 최신 릴리스의 `latest.yml`**을 보고 새 버전을 찾습니다. 이 파일이 없거나 릴리스가 초안이면 업데이트되지 않습니다.
- 화면 문구 번역: `locales-src/keys.json`(한국어 원문) + `locales-src/<언어>.tsv` → `node scripts/build-locales.js`
- API 키는 Windows 계정 단위로 암호화되어 `%APPDATA%\Duet\settings.json`에 저장됩니다.

---

<p align="center"><img src="branding/nyan-signal-icon.svg" alt="" width="48"><br><sub>© 2026 Nyan☆Signal Studio</sub></p>
