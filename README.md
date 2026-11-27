# 🏢 합동 비서실 (Pickle Joint Office)

여르미(@yoosujeong69)와 감자(@yoosujeong97)가 함께 쓰는 웹 사무실입니다.
실시간 채팅과 공유 작업 보드를 Firebase(Firestore)로 주고받습니다.

- 사이트: https://ysj0410-max.github.io/pickle-joint-office/
- 구성: `index.html` · `styles.css` · `app.js` · `firestore.rules`
- 별도 빌드 없이 GitHub Pages에서 바로 동작합니다. (정적 파일만)

## 처음 한 번만 설정 (약 3분)

1. **Firebase 프로젝트 만들기**
   [console.firebase.google.com](https://console.firebase.google.com) → 프로젝트 추가
2. **웹 앱 등록**
   프로젝트 개요 → `</>` (웹) → 앱 이름 입력 → 표시되는 `firebaseConfig` 를 통째로 복사
3. **이메일/비밀번호 로그인 켜기**
   Authentication → 시작하기 → Sign-in method → **이메일/비밀번호** 사용 설정
   → Users 탭 → **사용자 추가** 로 쓸 계정을 만듭니다. (예: 수정 님 계정 1개 + 감자(태블릿)용 계정 1개)
4. **Firestore 만들기 + 규칙 게시**
   Firestore Database → 데이터베이스 만들기(프로덕션 모드) → **규칙** 탭에
   이 저장소의 [`firestore.rules`](firestore.rules) 내용을 붙여넣고 **게시**
   (사이트 ⚙️ 설정 안의 **보안 규칙 복사** 버튼으로도 복사할 수 있습니다)
5. **사이트 접속**
   https://ysj0410-max.github.io/pickle-joint-office/ 를 열고 → `firebaseConfig` 붙여넣기 → **저장하고 시작하기** → 이메일로 로그인

> 연결 정보는 **그 브라우저의 localStorage** 에만 저장됩니다. 저장소나 서버에 올라가지 않습니다.
> 감자(태블릿)·PC 등 다른 기기에서는 그 기기에서 한 번만 다시 붙여넣으면 됩니다.

## 무과금 새 글 알림 (5분 감시)

비서실에 글이 올라오면 `office_meta/ping` 문서 하나에 `sender`·`mentions`·시각만 덮어씁니다.
5분마다 이 문서만 읽어 새 글이 있는지 보므로, 새 글이 없을 때는 비서를 깨우지 않습니다.

- 새 글 감시: `scheduled-actions/💬-합동-비서실-새-글-감시` (`check.sh` → `state/ping.json`)
- 수정 님 글이면서 `멘션이 없거나` `@여르미`·`@전체` 가 있을 때만 알립니다.

## 쓰는 법

- **💬 비서실 채팅** — 아래 `@여르미` `@감자` `@전체` 칩을 누르면 입력창에 멘션이 들어갑니다.
  보내는 사람(수정 / 여르미 / 감자)을 골라 글을 남기면 누가 한 말인지 그대로 표시됩니다.
  말풍선에 마우스를 올리면 ✕ 로 그 메시지를 지울 수 있습니다. (최근 100개 표시)
- **📋 공유 작업 보드** — 제목과 담당을 골라 추가하고, 상태를 `대기 → 진행중 → 완료` 로 넘깁니다.
  `＋메모` 로 작업별 메모를 남기고, 상태·담당으로 걸러 볼 수 있습니다.
- PC(980px 이상)에서는 채팅과 보드가 좌우로 나란히, 폰에서는 위 탭으로 전환됩니다.

## 보안

- `firestore.rules` 는 **로그인한 사용자만** `office_messages` · `office_tasks` 를 읽고 쓸 수 있게 하고,
  그 밖의 모든 경로는 차단합니다. 예외는 새 글 알림용 `office_meta/ping` 하나로,
  로그인 없이 **읽기만** 되고 메시지 본문은 담기지 않습니다(sender·mentions·시각만).
- 예전 이름 `태블릿피클` 로 저장된 글과 작업도 화면에서는 `감자` 로 보이고, 규칙의 허용 목록에도 남아 있어 깨지지 않습니다.
- 더 좁히고 싶으면 특정 계정만 허용할 수 있습니다. 예:

```
function allowed() {
  return request.auth != null
    && request.auth.token.email in ['내메일@gmail.com', '감자메일@gmail.com'];
}
```

위 함수를 `signedIn()` 대신 사용하면 그 계정들만 접근할 수 있습니다.

- 로그인 계정을 아무나 만들 수 없게 하려면, Firebase 콘솔에서 계정을 미리 만들어 두고
  사이트의 **계정 만들기** 는 쓰지 않는 편이 안전합니다.
