# graph/vN/ 의 CSV를 Neo4j(AuraDB)에 넣기. 드라이버 없이 Query API(HTTPS)만 씀.
#   NEO4J_URI · NEO4J_USERNAME · NEO4J_PASSWORD (· NEO4J_DATABASE) 환경 변수를 읽음. 값은 출력하지 않음.
#   python web/tools/load_aura.py graph/v3/
# 주의: 데이터베이스에 있던 노드 · 관계를 모두 지우고 새로 넣음.
import base64, csv, json, os, re, sys, urllib.request, urllib.error

BASE = sys.argv[1] if len(sys.argv) > 1 else "graph/v3/"
host = re.sub(r"[:/].*$", "", re.sub(r"^[a-z0-9+]+://", "", os.environ["NEO4J_URI"].strip(), flags=re.I))
# 데이터베이스 이름: 정해 주지 않으면 'neo4j' → 주소의 첫 마디(인스턴스 ID) → 사용자 이름 순서로 있는 것을 찾음
DBS = list(dict.fromkeys(x for x in [os.environ.get('NEO4J_DATABASE'), 'neo4j', host.split('.')[0], os.environ['NEO4J_USERNAME']] if x))
URL = None
AUTH = "Basic " + base64.b64encode(f"{os.environ['NEO4J_USERNAME']}:{os.environ['NEO4J_PASSWORD']}".encode()).decode()

def call(db, statement, parameters):
    req = urllib.request.Request(f"https://{host}/db/{db}/query/v2", data=json.dumps({"statement": statement, "parameters": parameters}).encode(),
                                 headers={"Content-Type": "application/json", "Accept": "application/json", "Authorization": AUTH})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        if "DatabaseNotFound" in body:
            return None
        sys.exit(f"Neo4j 응답 {e.code}: {body[:300]}")
    except urllib.error.URLError as e:
        sys.exit(f"Neo4j에 닿지 않음(꺼져 있거나 멈춘 상태인지 Aura 콘솔에서 확인): {e.reason}")

def q(statement, **parameters):
    global URL
    if URL is None:                                   # 처음 한 번: 있는 데이터베이스 이름 찾기
        for db in DBS:
            if call(db, "RETURN 1", {}) is not None:
                URL = db; break
        else:
            sys.exit("데이터베이스를 찾지 못함. 저장소 비밀 값 NEO4J_DATABASE에 Aura의 데이터베이스 이름을 넣기")
    out = call(URL, statement, parameters)
    if out is None:
        sys.exit("데이터베이스를 찾지 못함")
    if out.get("errors"):
        sys.exit(f"Neo4j 오류: {out['errors'][0].get('message', '')[:300]}")
    return out["data"]["values"]

def rows(name):
    with open(os.path.join(BASE, name), encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))

def batches(xs, n=500):
    for i in range(0, len(xs), n):
        yield xs[i:i + n]

print("지우는 중")
while q("MATCH (n) WITH n LIMIT 2000 DETACH DELETE n RETURN count(*) AS n")[0][0]:
    pass
for label in ["Person", "Place", "Org", "Object", "Chapter", "Paragraph", "Utterance"]:
    q(f"CREATE CONSTRAINT {label.lower()}_id IF NOT EXISTS FOR (n:{label}) REQUIRE n.id IS UNIQUE")

INT = {"Chapter": ["order"], "Paragraph": ["seq", "order"]}          # 정수로 넣는 속성(나머지는 글자 그대로)
total_n = total_r = 0
for name in sorted(os.listdir(BASE)):
    m = re.fullmatch(r"nodes_(\w+)\.csv", name)
    if not m:
        continue
    label, data = m.group(1), rows(name)
    for r in data:
        for k in INT.get(label, []):
            r[k] = int(r[k])
    for b in batches(data):
        q(f"UNWIND $rows AS row MERGE (n:{label} {{id: row.id}}) SET n += row", rows=b)
    total_n += len(data); print(f"노드 {label}: {len(data)}")
for name in sorted(os.listdir(BASE)):
    m = re.fullmatch(r"rels_([A-Z_]+)_([A-Za-z]+)_([A-Za-z]+)\.csv", name)
    if not m:
        continue
    typ, a, b_ = m.groups(); data = rows(name)
    for b in batches(data):
        q(f"UNWIND $rows AS row MATCH (s:{a} {{id: row.start}}), (e:{b_} {{id: row.end}}) CREATE (s)-[r:{typ}]->(e) SET r += row.props",
          rows=[{"start": r["start"], "end": r["end"], "props": {k: v for k, v in r.items() if k not in ("start", "end")}} for r in b])
    total_r += len(data); print(f"관계 {typ} ({a}→{b_}): {len(data)}")
n = q("MATCH (n) RETURN count(n)")[0][0]; r = q("MATCH ()-[r]->() RETURN count(r)")[0][0]
print(f"넣은 것: 노드 {total_n} · 관계 {total_r} / 데이터베이스: 노드 {n} · 관계 {r}")
if (n, r) != (total_n, total_r):
    sys.exit("CSV와 데이터베이스의 개수가 다름")
