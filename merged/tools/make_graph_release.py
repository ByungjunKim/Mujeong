# 통합본 vN → 그래프 vN 한 번에 만들기 (14주차, 2026-12-01)
#   python merged/tools/make_graph_release.py v2 --raw ../KNoTE/rawdata [--next v3] [--rag]
# 하는 일
#   1. 통합본 검사: well-formed · 충돌 표식 · 중복 ID · 등록부에 없는 ID · 원문(위키문헌 수집본) 대조
#   2. graph/vN/ 만들기 (tei2graph.py) · load_neo4j.cypher의 주소를 graph/vN/으로
#   3. graph/vN/crm/ 만들기 (tei2crm.py, rdflib가 있을 때)
#   4. graph/vN/MANIFEST.json (저본 sha256 · 마지막 커밋 · 개수 · 알려진 문제) · graph/README.md 표에 한 줄
#   5. (--next v3) 다음 판 통합본을 사본으로 만들기 — 헤더 부제와 revisionDesc 한 줄만 다름
#   6. (--rag) rag/vN/ 벡터 꾸러미 만들기 (sentence-transformers 필요)
# 커밋 · 푸시는 하지 않음 — 끝나면 할 명령을 알려 줌
import sys, os, re, json, hashlib, subprocess, datetime, argparse, collections
from lxml import etree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
T = "{http://www.tei-c.org/ns/1.0}"; XID = "{http://www.w3.org/XML/1998/namespace}id"
ap = argparse.ArgumentParser()
ap.add_argument("ver"); ap.add_argument("--raw"); ap.add_argument("--next"); ap.add_argument("--rag", action="store_true")
a = ap.parse_args()
V = a.ver
SRC = os.path.join(ROOT, "merged", f"무정_통합본_{V}.xml")
OUT = os.path.join(ROOT, "graph", V)
today = datetime.date.today().isoformat()
py = sys.executable


def sh(*cmd):
    return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)


# 1. 검사
raw = open(SRC, encoding="utf-8").read()
marks = [l for l in raw.splitlines() if re.match(r"^(<<<<<<<|=======|>>>>>>>)", l.strip())]
root = etree.fromstring(raw.encode("utf-8"))          # well-formed가 아니면 여기서 멈춤
ids_all = [e.get(XID) for e in root.iter() if isinstance(e.tag, str) and e.get(XID)]
dup = [k for k, v in collections.Counter(ids_all).items() if v > 1]
defined = set(ids_all)
body = root.find(".//" + T + "body")
undef = collections.Counter(i.lstrip("#") for e in body.iter() if isinstance(e.tag, str)
                            for at in ("ref", "who") for i in (e.get(at) or "").split() if i.lstrip("#") not in defined)
check = {"well-formed": "통과", "충돌 표식": len(marks), "중복 xml:id": dup, "등록부에 없는 ID": dict(undef)}
if a.raw:
    sys.path.insert(0, HERE)
    import rawalign as RA
    RA.load(a.raw)
    units = list(body.iter(T + "p", T + "l"))
    ev = RA.align([RA.norm(RA.txt(u)) for u in units])
    def chap(u):
        return next(d.get("n") for d in u.iterancestors(T + "div") if d.get("type") == "chapter")
    check["원문 대조"] = dict(collections.Counter(e["종류"] for e in ev))
    check["원문과 다른 곳"] = [{"장": chap(units[e["p"]]), "행": units[e["p"]].sourceline, "종류": e["종류"], "원문 문단(0부터)": e.get("원문")}
                         for e in ev if e["종류"] != "일치"]
print(json.dumps(check, ensure_ascii=False, indent=1))
if marks or dup:
    sys.exit("충돌 표식이나 중복 ID가 있어 멈춤 — 먼저 고치기")

# 2. 그래프
r = sh(py, os.path.join(HERE, "tei2graph.py"), SRC, OUT)
if r.returncode != 0 and not os.path.exists(os.path.join(OUT, "report.json")):
    sys.exit(r.stdout + r.stderr)
cy = os.path.join(OUT, "load_neo4j.cypher")
c = open(cy, encoding="utf-8").read()
c = c.replace("/graph/v1/", f"/graph/{V}/").replace("graph/v1/ 을", f"graph/{V}/ 을").replace("다른 판이면 v1을 바꾼다", "다른 판이면 판 이름을 바꾸기")
open(cy, "w", encoding="utf-8").write(c)
rep = json.load(open(os.path.join(OUT, "report.json"), encoding="utf-8"))

# 3. CIDOC CRM
crm = None
try:
    import rdflib  # noqa
    os.makedirs(os.path.join(OUT, "crm"), exist_ok=True)
    ttl = os.path.join(OUT, "crm", f"mujeong_crm_{V}.ttl")
    sh(py, os.path.join(HERE, "tei2crm.py"), SRC, ttl)
    crm = json.load(open(ttl.rsplit(".", 1)[0] + "_report.json", encoding="utf-8"))
except ImportError:
    print("rdflib가 없어 crm/은 건너뜀 (pip install rdflib)")

# 4. MANIFEST · README
last = sh("git", "log", "-1", "--format=%H %ad %s", "--date=iso", "--", os.path.relpath(SRC, ROOT)).stdout.strip()
rows = {f: sum(1 for _ in open(os.path.join(OUT, f), encoding="utf-8")) - 1 for f in sorted(os.listdir(OUT)) if f.endswith(".csv")}
man = {"이름": f"『무정』 그래프 {V}", "만든 날": today,
       "저본": {"파일": f"merged/무정_통합본_{V}.xml",
              "sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest(),
              "마지막으로 고친 커밋": last,
              "설명": (f"통합본 {V}를 {today}에 동결한 판. 이후 수정은 통합본 {a.next}에서." if a.next
                     else f"통합본 {V}의 {today} 커밋 {last[:7]}에서 만든 판. {V}는 계속 고치는 중이므로 이 그래프의 저본은 위 커밋과 sha256.")},
       "변환기": "merged/tools/tei2graph.py (CSV · Cypher), merged/tools/tei2crm.py (CIDOC CRM), merged/tools/make_graph_release.py",
       "노드": rep["노드"], "노드 합계": sum(rep["노드"].values()),
       "관계": rep["관계"], "관계 합계": sum(rep["관계"].values()),
       "파일별 행 수": rows,
       "검사": check,
       "알려진 문제": {k: rep[k] for k in rep if k not in ("노드", "관계")}}
if crm:
    man["CIDOC CRM 트리플"] = crm.get("트리플")
json.dump(man, open(os.path.join(OUT, "MANIFEST.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
rd = os.path.join(ROOT, "graph", "README.md")
t = open(rd, encoding="utf-8").read()
state = "동결" if a.next else "기준, 계속 고치는 중"
row = (f"| [`{V}/`]({V}/) | `merged/무정_통합본_{V}.xml` ({today} 커밋 {last[:7]} {state}) | {today} | "
       f"{man['노드 합계']:,} | {man['관계 합계']:,} |")
if f"[`{V}/`]" not in t:
    t = re.sub(r"(\| \[`v1/`\]\(v1/\)[^\n]*\n)", lambda m: m.group(1) + row + "\n", t, count=1)
    open(rd, "w", encoding="utf-8").write(t)

# 5. 다음 판
if a.next:
    nxt = os.path.join(ROOT, "merged", f"무정_통합본_{a.next}.xml")
    if os.path.exists(nxt):
        print(f"{a.next}가 이미 있어 만들지 않음")
    else:
        s = re.sub(r'<title type="sub">[^<]*</title>',
                   f'<title type="sub">1–126장 통합본 ({a.next}, {today}부터 함께 고치는 판)</title>', raw, count=1)
        line = (f'      <change when="{today}" who="#merge">{a.next}: {today}에 동결한 {V}(sha256 {man["저본"]["sha256"][:8]}…, '
                f'그래프 {V}의 저본)의 사본으로 시작함. 본문 · 등록부 · 태그는 {V}와 같고 헤더의 부제와 이 기록만 다름.</change>\n')
        s = s.replace("    </revisionDesc>", line + "    </revisionDesc>", 1)
        open(nxt, "w", encoding="utf-8").write(s)
        print(f"만듦: merged/무정_통합본_{a.next}.xml")

# 6. 벡터 꾸러미
if a.rag:
    r = sh(py, os.path.join(ROOT, "rag", "tools", "build_vectors.py"), f"graph/{V}/", f"rag/{V}")
    print(r.stdout[-800:], r.stderr[-800:])

print(f"\n그래프 {V}: 노드 {man['노드 합계']:,} · 관계 {man['관계 합계']:,}" + (f" · CRM 트리플 {crm['트리플']:,}" if crm else ""))
print("다음 명령으로 올리기 (올라가는 파일을 git status로 먼저 보기):")
add = f"graph/{V} graph/README.md" + (f" merged/무정_통합본_{a.next}.xml" if a.next else "") + (f" rag/{V}" if a.rag else "")
print(f"  git status\n  git add {add}\n  git commit -m \"graph/{V}: 통합본 {V}({today} 커밋 {last[:7]})에서 만든 그래프 데이터\"\n  git push")
