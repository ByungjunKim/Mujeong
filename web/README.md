# web — 『무정』 챗봇 웹 시연

- 14주차 실습 C의 연구용 · 캐릭터 챗봇(Colab + Neo4j)을 『무정』 한 편에 맞춰 웹 페이지로 옮긴 것
- 주소: <https://byungjunkim.com/Mujeong/> (아래 1번을 한 뒤부터 열림)
- 자료: [`graph/v3/`](../graph/v3/)(그래프)와 `rag/v3/`(벡터, [`rag/README.md`](../rag/README.md))
- 언어모델: DeepSeek `deepseek-flash`, 생각(thinking) 끔

## 구조
| 곳 | 하는 일 | 폴더 |
|---|---|---|
| 브라우저 (GitHub Pages) | 그래프 CSV · 벡터 읽기, 하이브리드 검색, 그래프 도구 4개, 연구용 · 캐릭터 챗봇의 흐름, DeepSeek 호출 | [`site/`](site/) |
| Cloudflare Worker | Neo4j 읽기 질의 중계(접속 정보 보관), 시연 모드일 때만 DeepSeek 호출 대행, 익명 의견을 저장소 이슈로 올리기 | [`worker/`](worker/) |
| Neo4j AuraDB | 그래프 v3 보관. Cypher 질의(Text2Cypher 포함) | [`tools/load_aura.py`](tools/load_aura.py)로 적재 |

- 검색: 뜻 검색(`multilingual-e5-small` 벡터). 질문 벡터는 브라우저에서 [transformers.js](https://huggingface.co/docs/transformers.js)로 계산(처음 한 번 모델 약 118MB를 받음). 모델을 받지 못하면 글자 검색(2–3글자 조각 TF-IDF)으로 대신함. 섞는 비율은 `W_SPARSE`
- Neo4j가 켜져 있을 때: 말 많은 인물 · 함께 나오는 인물 · 누가 누구를 입에 올렸나는 Cypher로 세고, 도구에 없는 구조 질문은 Text2Cypher로 질의를 새로 씀
- Neo4j가 꺼져 있을 때: 같은 CSV에서 브라우저가 도구 4개를 계산. Text2Cypher만 쓸 수 없고(원문 검색으로 대신 답함) 나머지는 그대로 작동
- 화면 위쪽 표시줄에서 지금 상태(검색 방식 · Neo4j · LLM)를 볼 수 있음

## 키를 두는 곳
| 값 | 두는 곳 | 저장소 · 페이지 코드에 |
|---|---|---|
| 방문자의 DeepSeek 키 | 방문자 브라우저 탭(sessionStorage). 탭을 닫으면 사라짐 | 없음 |
| Neo4j 접속 정보 | GitHub 저장소 비밀 값 → Worker 비밀 값 | 없음 |
| 시연용 DeepSeek 키 · 접속 코드 | GitHub 저장소 비밀 값. **시연 모드를 켠 동안에만** Worker 비밀 값으로 복사, 끄면 Worker에서 지움 | 없음 |
| (페이지에서 켤 때) 시연용 키 · 접속 코드 | 켠 동안에만 Worker의 KV. 만료 시간이 지나면 자동 삭제 | 없음 |
| 운영자 비밀번호 | GitHub 저장소 비밀 값 `DEMO_ADMIN_PASSWORD` → Worker 비밀 값 | 없음 |
| 의견을 이슈로 올릴 GitHub 토큰 | GitHub 저장소 비밀 값 `FEEDBACK_GITHUB_TOKEN` → Worker 비밀 값 | 없음 |

- 브라우저에서 DeepSeek을 직접 부르지 못하는 환경(CORS)이면 방문자 키를 Worker가 받아 그대로 전달함. Worker는 키를 저장하거나 기록하지 않음

## 처음 한 번 설치
1. **GitHub Pages 켜기**: 저장소 Settings → Pages → Source를 **GitHub Actions**로. 그 뒤 Actions → `시연 페이지 배포` → Run workflow (또는 main에 `web/site/`를 고친 커밋이 들어가면 자동 실행)
   - 여기까지만 해도 페이지는 작동함(방문자 키 · 브라우저 계산). 아래는 Neo4j와 시연 모드를 붙일 때
2. **Neo4j 넣기**: [Aura 콘솔](https://console.neo4j.io)에서 인스턴스를 켜고, 저장소 Settings → Secrets and variables → Actions → Secrets에 `NEO4J_URI`(예: `neo4j+s://xxxx.databases.neo4j.io`) · `NEO4J_USERNAME` · `NEO4J_PASSWORD` 넣기. Actions → `Neo4j에 그래프 넣기` → confirm에 `yes`
   - **주의: 그 데이터베이스에 있던 것을 모두 지우고 『무정』 그래프 v3을 넣음.** Aura Free는 인스턴스가 하나이므로 14주차 실습 C의 34편 그래프가 들어 있다면 지워짐(실습 노트에서 다시 넣을 수 있음)
3. **Worker 올리기**: Cloudflare 무료 계정을 만들고, [API 토큰](https://dash.cloudflare.com/profile/api-tokens)을 'Edit Cloudflare Workers' 템플릿으로 발급. 저장소 Secrets에 `CLOUDFLARE_API_TOKEN` · `CLOUDFLARE_ACCOUNT_ID` 넣고 Actions → `Worker 배포` 실행
   - 실행 기록 끝에 나오는 주소(`https://mujeong-demo.<계정 이름>.workers.dev`)를 저장소 Settings → Secrets and variables → Actions → **Variables**에 `WORKER_URL`로 넣고 `시연 페이지 배포`를 다시 실행
   - Cloudflare에서 workers.dev 하위 주소를 아직 정하지 않았다면 대시보드의 Workers & Pages에서 먼저 정해야 할 수 있음
4. **시연 모드 준비**(쓸 때만): 저장소 Secrets에 `DEEPSEEK_API_KEY`(시연용 키) · `DEMO_CODE`(4글자 이상의 접속 코드) 넣어 두기

## 시연할 때
1. 전날: Aura 콘솔에서 인스턴스가 Running인지 확인. 멈춰 있으면 Resume (Aura Free는 쓰기 질의가 3일 없으면 자동으로 멈추고, 멈춘 채 30일이 지나면 지워짐 → 지워졌으면 '처음 한 번 설치' 2번을 다시)
2. 시연 직전: Actions → `시연 모드` → mode `on`, hours에 켜 둘 시간. 청중에게 접속 코드를 알려 주면 설정 창에 '시연 접속 코드' 칸이 나타남
3. 끝난 뒤: Actions → `시연 모드` → mode `off`. Worker에서 키와 코드가 지워졌는지 워크플로가 확인함. 잊더라도 정한 시간이 지나면 Worker가 시연 모드를 닫음(이때는 키가 Worker에 남아 있으므로 `off`를 실행해 지우기)
- 접속 코드를 바꾸려면 `DEMO_CODE` 비밀 값을 고치고 `on`을 다시 실행

### 페이지에서 바로 켜고 끄기 (운영자)
- 준비(한 번): 저장소 Secrets에 `DEMO_ADMIN_PASSWORD`(12글자 이상)를 넣고 `Worker 배포`를 실행. 워크플로가 상태를 둘 KV(`mujeong-demo-state`)를 만들어 Worker에 붙임
- 쓰는 법: 시연 페이지 주소 끝에 `?admin`을 붙여 열고 → 설정 → '시연 모드 관리 (운영자)'에서 운영자 비밀번호 · 접속 코드 · 켜 둘 시간을 넣고 '켜기'. 끝나면 '끄기'
- 키는 다시 넣지 않아도 됨: 저장소 비밀 값 `DEEPSEEK_API_KEY`가 있으면 Worker를 배포할 때 Worker 비밀 값 `STORED_DEEPSEEK_KEY`로 들어가고, 키 칸을 비우고 켜면 그 키를 씀(다른 키를 쓰려면 키 칸에 직접 넣기). 이 키는 Cloudflare에 계속 들어 있지만 시연 모드를 켜고 접속 코드가 맞을 때만 쓰임. 저장소의 키를 바꾸면 Actions → `Worker 배포`를 한 번 실행
- 키는 Worker의 KV에만 들어가고 브라우저로 돌아오지 않음. 정한 시간이 지나면 KV가 스스로 지움(끄기를 잊어도 키가 남지 않음)
- 끄기는 길어도 1분쯤 안에 모든 곳에 반영됨(KV가 퍼지는 시간)
- 접속 코드는 4글자 이상. 짧은 코드를 하나씩 대 보는 것을 막으려고, 10분에 20번 넘게 틀린 코드가 들어오면 그 10분 동안 시연 모드 호출을 모두 거절함(이때는 맞는 코드를 가진 청중도 잠시 못 씀)
- 운영자 비밀번호를 10분에 10번 틀리면 그 10분 동안 잠김(누가 일부러 잠가도 워크플로 방식은 쓸 수 있음)
- 이 방식에서는 저장소 Secrets의 `DEEPSEEK_API_KEY` · `DEMO_CODE`가 필요 없음. 워크플로 방식(위)과 함께 두어도 됨
- 시연 모드에서는 모델(`deepseek-flash`) · 출력 길이(1,000토큰 이하) · 입력 길이(60,000자 이하)를 Worker가 정함. 호출 횟수 상한은 없으므로 코드는 그 자리의 청중에게만 알리고 DeepSeek 쪽 잔액을 작게 두기

## 의견 남기기 (익명 의견 → 저장소 이슈)
- 화면 오른쪽 위 '의견 남기기' → 갈래(고쳐 주세요 · 추가해 주세요 · 기타)와 글(5–2,000자), 별명(안 적어도 됨)을 받아 Worker(`/feedback`)가 이 저장소의 [이슈](https://github.com/ByungjunKim/Mujeong/issues?q=is%3Aissue+label%3A%EC%9D%98%EA%B2%AC)로 올림. 딱지는 `의견` + 갈래
- 준비(한 번)
  1. GitHub → Settings → Developer settings → [Fine-grained tokens](https://github.com/settings/personal-access-tokens/new)에서 토큰 발급: Repository access는 **Only select repositories → Mujeong**, Permissions는 **Issues: Read and write** 하나만
  2. 저장소 Settings → Secrets and variables → Actions → Secrets에 `FEEDBACK_GITHUB_TOKEN`으로 넣고 Actions → `Worker 배포` 실행(딱지 네 개도 이때 만듦)
  - 토큰이 없으면 '의견 남기기'를 눌렀을 때 저장소 이슈로 가는 링크만 보임. 토큰에는 만료일이 있으므로 만료되면 새로 발급해 같은 순서로
- 익명: 이름 · 연락처를 받지 않음. 보낸 곳의 IP는 횟수 제한에만 쓰고 저장하지 않음(날짜 · 시각과 섞어 해시한 값만 Worker KV에 1시간 남음). 이슈는 토큰 주인(저장소 주인)의 계정으로 올라오며, 본문 끝에 익명 의견임을 적어 둠
- 막아 둔 것: 글은 코드 블록에 넣어 올림(@이름 알림 · 링크 · 그림 · 다른 이슈 참조가 작동하지 않음), 같은 곳에서 한 시간에 5건 · 모두 합쳐 하루 100건까지, 허용한 페이지 주소에서 온 요청만 받음, 자동 프로그램용 숨은 칸
- 유의: 공개 저장소라 올라온 의견은 누구나 봄. 부적절한 글은 이슈에서 직접 지우거나 닫아야 함. GitHub은 자기 계정으로 만든 이슈는 알림을 보내지 않으므로, 새 의견은 이슈 목록에서 확인(또는 저장소 Watch → Custom → Issues를 켜도 자기 글은 알림이 오지 않음)
- 확인한 것(2026-12-24): 가짜 GitHub 응답으로 Worker의 길이 · 횟수 제한 · 딱지 없이 다시 올리기 · 숨은 칸 · 다른 주소 거절, 브라우저에서 화면 흐름. 실제 GitHub 이슈가 만들어지는지는 토큰을 넣은 뒤 페이지에서 한 건 남겨 확인해야 함

## 그래프 · 벡터를 새 판으로 바꿀 때
- 통합본 v3을 동결하면 `python merged/tools/make_graph_release.py v3 --raw ../KNoTE/rawdata`로 `graph/v3/`을 다시 만들어 커밋 → 페이지 배포가 벡터를 새로 만듦 → `Neo4j에 그래프 넣기`를 다시 실행
- 판 이름을 바꾸면(v4 등) `site/js/config.js`의 `VERSION`, 워크플로의 `VER` · `graph/v3` 경로를 함께 고치기

## 컴퓨터에서 열어 보기
```
mkdir -p _site/data/graph && cp -r web/site/. _site/ && cp graph/v3/*.csv graph/v3/MANIFEST.json _site/data/graph/
python -m http.server 8000 --directory _site      # http://localhost:8000
node web/tools/check_search.mjs graph/v3/          # 글자 검색 점검 (질문 10개)
```
- 벡터(`_site/data/rag/`)가 없으면 글자 검색만으로 작동

## 확인한 것과 확인하지 못한 것 (2026-12-10)
- 확인함(모의 LLM · 모의 Worker로 브라우저에서 실행): 데이터 읽기, 글자 검색(scikit-learn `TfidfVectorizer`와 점수 일치), 그래프 도구 4개의 값, 연구용 · 캐릭터 · 견주기 흐름, 답 검사, 시연 코드 · 방문자 키 경로, Worker의 읽기 전용 거름 · 접속 코드 · 만료 처리
- 검색 점검(GitHub 러너, 브라우저와 같은 ONNX q8 질문 벡터 × PyTorch 문서 벡터, 『무정』 질문 10개의 위 5개 문단): 뜻만 9/10 · 글자만 7/10 · 섞기 1:1 6/10 · 1:0.5 7/10 · 1:0.3 7/10. 이 질문들에서는 뜻 검색만 쓰는 쪽이 가장 좋았음. 그래서 기본값은 뜻 검색만(`site/js/config.js`의 `W_SPARSE: 0`, 0보다 크게 두면 그 비율로 글자 검색을 섞음). 임베딩 모델을 받는 동안에는 첫 질문이 모델을 기다리고, 받지 못하면 글자 검색으로 대신하며 답에 알림을 붙임. 질문 10개로 잰 값이라 참고용
- 검색이 놓친 질문과 고친 방법(2026-12-11): "영채가 죽기로 마음먹고 남긴 편지에는 무슨 말이 적혀 있나?"에서 편지 본문(50장 2~11문단)은 뜻 검색 50위 밖(가장 높은 것이 50장-11의 50위), 위 8개에는 편지를 가지러 가는 49장-1만 들어옴. 편지 본문 문단에는 '편지' · '죽기로' 같은 말이 없고 내용이 열 문단에 나뉘어 있기 때문. 그래서 ① 계획 단계에서 검색 문장을 최대 2개 바꿔 써서 순위를 합치고 ② 찾은 문단 8개로 답할 수 있는지 한 번 묻고, 모자라면 고른 문단의 뒤(그 장 끝 + 다음 장 끝까지)나 앞을 이어 읽은 뒤 답함. 답 위의 '길'에 이어 읽은 범위 표시. 모의 LLM으로 흐름만 확인, 실제 DeepSeek의 판단은 미확인
- 코랩 실습(14주차 실습 C)과 견주기(2026-12-11, GitHub 러너, 같은 질문 10개의 위 6개 문단): 코랩 설정(PyTorch 질문 벡터 · 뜻 1 : 글자 1) 7/10 · 맞은 문단 21, 웹 설정(ONNX q8 질문 벡터 · 뜻만) 9/10 · 26, PyTorch · 뜻만 9/10 · 28. 두 질문 벡터의 코사인은 0.994~0.997. 프롬프트 · 청크 · 문단 수(6) · 온도 · 생각 모드 끔은 노트와 같음. 편지 질문은 코랩 설정에서도 50장을 찾지 못함. 실제 답 품질(LLM)은 견주지 못함
- 예시 질문 끝까지 돌려 보기(2026-12-11, GitHub 러너의 브라우저 · 실제 임베딩 모델 · Worker · DeepSeek): Actions → 시연 페이지 배포 → Run workflow에서 `e2e` 켜기(저장소 비밀 값 `DEEPSEEK_API_KEY` 사용, 16개 질문에 호출 50번 안팎 · 입력 26만 토큰쯤). 연구용 예시 6개 + 검색 점검 질문 10개 모두 답이 나옴. 이 점검으로 찾아 고친 것: ① 편지 질문에서 LLM이 이어 읽을 곳을 잘못 골라(55장 · 35장) 여전히 못 찾음 → 답이 "근거에서 찾지 못했습니다"이면 아직 읽지 않은 위쪽 문단 셋의 뒤를 읽고 한 번 더 답함(49장-2~50장-11을 읽어 편지 본문으로 답함) ② "영채는 몇 장에 나오나?"가 38장에서 끊김(표를 30행에서 잘라 넘겼기 때문) → 글자 수 기준으로 200행까지 넘기고 전체 행 수를 알려 줌(97개 장) ③ 답에 "…는 근거에서 찾지 못했습니다"가 한 문장만 있어도 문장 판정을 건너뛰던 것. 브라우저에서 DeepSeek 직접 호출(CORS)이 되는 것도 확인
- 검색 정확도 실험과 장 색인(2026-12-11, GitHub 러너, 검색 점검 질문 10개)
  - 더 큰 임베딩 모델은 이 질문들에서 낫지 않았음. 문단 검색 위 8개 기준(PyTorch 원본 모델): e5-small 적중 질문 9/10 · 맞은 문단 37 · MRR 0.77, e5-base 9/10 · 29 · 0.57, bge-m3 9/10 · 30 · 0.77. 편지 질문의 본문(50~51장) 첫 순위는 e5-small 40위, e5-base 6위, bge-m3 31위. 브라우저용 q8 ONNX 파일 크기는 e5-small 118MB, e5-base 279MB, bge-m3 570MB(Hugging Face `Xenova/…/onnx` 파일 목록에서 확인). 큰 모델의 브라우저 로딩 시간은 재지 않음
  - 장 요약을 임베딩해 장을 찾는 방법(요약 색인의 위 3개 장에 정답 장이 든 질문): e5-small 7/10, e5-base 7/10, bge-m3 9/10
  - 채택한 방법: 장 요약 126개(`web/data/chapter_notes_v3.json`, 약 3만 8천 자)를 계획 단계 프롬프트 앞에 붙여 LLM이 읽을 장을 최대 3개 고르게 하고, 그 장을 통째로(합쳐 1만 자까지) 근거에 더함. 이어 읽기 판단 호출은 건너뜀(장 색인 파일이 없거나 장을 못 고르면 예전 방식 그대로). 고른 장이 정답 범위에 든 질문 10/10(첫째로 고른 장 기준 9/10)
  - 같은 실행에서 전후 비교(원문 검색 질문 10개, 실제 DeepSeek): 호출 4.0 → 3.0번, 걸린 시간 평균 5.8 → 5.3초, 문장 판정 '뒷받침' 40/47 → 45/50, 근거에 든 정답 장 문단 377 → 472개, 입력 토큰 평균 24,047 → 53,266(이 가운데 캐시 13,811 → 28,442). 편지 질문은 한 번에 50 · 51 · 49장을 골라 답함. 얻는 것은 호출 한 번과 안정성, 치르는 값은 입력 토큰 약 2.2배
  - 한계: 질문 10개뿐이고 정답 범위가 5~10개 장으로 느슨함. 장 요약은 DeepSeek이 만든 것으로 사람이 검수하지 않음(장 고르기에만 쓰고 답의 근거로 넘기지 않음). 그래프 판을 바꾸면 `web/data/chapter_notes_<판>.json`을 다시 만들어야 함(Actions → 시연 페이지 배포 → `lab` 켜기 → 로그의 NOTES 줄을 파일로 저장). 다시 돌려 보기: `e2e` 켜면 전후 비교 표가 함께 나옴
- 캐릭터와 대화 · 비교도 같은 점검에 넣음(2026-12-11, 15개 경우: 영채에게 병욱을 묻기 50장 · 126장, 영채의 형식 평가 30 · 60 · 100 · 126장, 혼인 질문을 네 인물에게, 소설 밖 물건 등). 시점 경계(50장의 영채는 병욱을 모름) · 소설 밖 물건 거절은 처음부터 맞음. 고친 것: ① 경계 판정이 '같은 문단에 이름이 함께 나옴'만으로 '아는 사이'라고 넘겨, 80장의 선형에게 영채를 물으면 근거가 [7장-1](형식의 생각 속)이었음 → 둘이 처음 말을 주고받은 곳(한쪽이 말한 문단에 다른 쪽이 나오고 앞뒤 두 문단 안에서 둘 다 말함)을 따로 계산해, 그 전이면 '함께 나오지만 말을 주고받는 장면은 없음 → 만났다고 단정하지 말 것'으로 넘김(선형–영채는 [119장-13]) ② '어떤 사람' 같은 막연한 별칭과 여러 인물이 함께 쓰는 별칭 때문에 엉뚱한 인물이 판정에 끼던 것. 말을 주고받은 곳은 태깅에서 계산한 어림이라 실제 첫 만남과 다를 수 있음
- 확인하지 못함(만든 환경에서 해당 서비스에 접속할 수 없었음)
  - DeepSeek 실제 호출과 답의 품질, 브라우저에서 `api.deepseek.com`을 직접 부를 수 있는지(CORS). 막혀 있으면 Worker를 거치도록 해 둠 → Worker가 없으면 방문자 키로도 쓸 수 없음
  - Aura의 Query API(`/db/neo4j/query/v2`) 실제 응답, Worker 실제 배포, 워크플로 실제 실행
- Neo4j 질의 주소(`/cypher`)는 접속 코드 없이 열려 있음. 쓰기 낱말(CREATE · MERGE · DELETE · SET · CALL 등)이 든 질의를 거르고 Query API에 `accessMode: Read`로 보내지만, 넣어 둔 자료는 공개 자료(CC BY)뿐이어야 함
