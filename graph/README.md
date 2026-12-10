# graph/ — 『무정』 그래프 데이터

- 통합 TEI에서 만든 속성 그래프
- 판마다 폴더를 따로 둠

| 판 | 저본 | 만든 날 | 노드 | 관계 |
|---|---|---|---|---|
| [`v1/`](v1/) | `merged/무정_통합본_v1.xml` (2026-11-23 동결, 커밋 bb9ea39) | 2026-11-23 | 4,468 | 16,576 |
| [`v2/`](v2/) | `merged/무정_통합본_v2.xml` (2026-11-30 커밋 9949ad1 동결) | 2026-11-30 | 4,419 | 16,685 |
| [`v3/`](v3/) | `merged/무정_통합본_v3.xml` (2026-12-10 커밋 43e1158 기준, 계속 고치는 중) | 2026-12-10 | 4,490 | 16,902 |

- v3은 통합본 v3이 아직 고치는 중일 때(2026-12-10) 웹 시연([`web/`](../web/))에 쓰려고 만든 판. 원문 대조(`--raw`)는 하지 않았고, v3을 동결하면 같은 명령으로 다시 만들기
- v2 · v3의 파일 구성은 v1과 같음

## v1/ 의 파일
| 파일 | 내용 |
|---|---|
| `nodes_Person.csv` 등 7개 | 노드. Person 168 · Place 138 · Org 41 · Object 4 · Chapter 126 · Paragraph 2,037(원문 글 포함) · Utterance 1,954 |
| `rels_*.csv` 10개 | 관계. 파일 이름은 `rels_관계_시작라벨_끝라벨.csv`, `start` · `end` 열이 양 끝 노드의 id |
| `load_neo4j.cypher` | Neo4j 5 · AuraDB에서 위 CSV를 이 저장소 주소로 바로 읽어 적재하는 Cypher |
| `report.json` · `MANIFEST.json` | 변환 보고와 저본 정보(sha256 · 커밋 · 개수 · 알려진 문제) |
| `crm/mujeong_crm_v1.ttl` | 같은 내용을 CIDOC CRM 7.1 어휘로 적은 RDF(Turtle, 트리플 30,513개). 작중 인물은 `mjo:Character` ⊂ E89. 이름공간 IRI는 임시 |

## 스키마
```
(Paragraph)-[:IN]->(Chapter)
(Person|Place|Org|Object)-[:MENTIONED_IN {surface, tag}]->(Paragraph)
(Person)-[:SAYS]->(Utterance)        소리 내어 한 말 (said, aloud가 false가 아님)
(Person)-[:THINKS]->(Utterance)      속마음 (said aloud="false")
(Utterance)-[:IN]->(Paragraph)
(Utterance)-[:REFERS_TO {surface}]->(Person)   말 속에서 가리킨 인물
```
- 노드 속성: Person(id · name · aliases · kind · sex · cert) / Chapter(id · n · type · order · title · source · resp) / Paragraph(id · chapter · seq · order · text) / Utterance(id · text · aloud · direct · chapter · paragraph · who)
- '함께 등장'은 저장하지 않음. 같은 문단을 공유하는지로 질의할 때 계산
- `said/@who`가 기관을 가리키는 2곳(22 · 25장, 동맹)은 `rels_SAYS_Org_Utterance.csv`에 있음
- Paragraph = 통합본의 `<p>` · `<l>`. v1에는 원문 한 문단을 여러 `<p>`로 나눈 곳이 있어(16 · 17 · 19 · 116장) 저본 문단 수(1,977)보다 많음 → `merged/기록/v1_최종검수_2026-11-23.md`

## 다시 만들기
```
# 한 번에 (검사 · 그래프 · CRM · MANIFEST · 이 표): KNoTE 저장소를 옆에 받아 두고
python merged/tools/make_graph_release.py v2 --raw ../KNoTE/rawdata

# 따로따로
python merged/tools/tei2graph.py merged/무정_통합본_v2.xml graph/v2
python merged/tools/tei2crm.py   merged/무정_통합본_v2.xml graph/v2/crm/mujeong_crm_v2.ttl   # rdflib 필요
```
