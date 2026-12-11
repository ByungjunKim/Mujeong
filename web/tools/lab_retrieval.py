# 검색 실험: 임베딩 모델과 '장 요약 색인'을 같은 질문 10개로 견줌 (GitHub 러너에서 실행, 결과는 출력만)
#   DEEPSEEK_API_KEY=… python web/tools/lab_retrieval.py graph/v3/ [요약 파일.json]
# 장 요약은 검색용 색인일 뿐 답의 근거로 쓰지 않음(근거는 늘 원문 문단)
import os, re, sys, json, time, csv, concurrent.futures as cf, urllib.request
import numpy as np
BASE = sys.argv[1]; NOTES = sys.argv[2] if len(sys.argv) > 2 else ""
MODELS = [m for m in os.environ.get("LAB_MODELS", "intfloat/multilingual-e5-small,intfloat/multilingual-e5-base,BAAI/bge-m3").split(",") if m]
P = list(csv.DictReader(open(BASE + "nodes_Paragraph.csv", encoding="utf-8")))
for p in P: p["ch"] = int(p["chapter"]); p["order"] = int(p["order"])
P.sort(key=lambda p: p["order"])
PERSON = {r["id"]: r["name"] for r in csv.DictReader(open(BASE + "nodes_Person.csv", encoding="utf-8"))}
who = {}
for m in csv.DictReader(open(BASE + "rels_MENTIONED_IN_Person_Paragraph.csv", encoding="utf-8")): who.setdefault(m["end"], []).append(PERSON.get(m["start"], m["start"]))
src = open("web/site/js/search.js", encoding="utf-8").read()
GOLD = [(q, int(a), int(b)) for q, a, b in re.findall(r"\['([^']+)', (\d+), (\d+)\]", src[src.index("GOLD_MJ"):])]
CH = sorted({p["ch"] for p in P}); TEXT = {c: "\n".join(p["text"] for p in P if p["ch"] == c) for c in CH}

def summarize(c):
    body = {"model": "deepseek-flash", "temperature": 0, "max_tokens": 500, "thinking": {"type": "disabled"}, "response_format": {"type": "json_object"},
            "messages": [{"role": "system", "content": "이광수 『무정』(1917)의 한 장을 읽고 검색용 색인을 만듭니다. 원문에 있는 내용만 씁니다. JSON으로만: {\"summary\": \"이 장에서 일어나는 일을 3–4문장으로. 누가 무엇을 하는지, 편지 · 연설 · 회상이 있으면 그 내용의 요지까지\", \"keywords\": [\"인물 · 장소 · 사물 · 사건 낱말 8–15개\"]}"},
                         {"role": "user", "content": f"[{c}장]\n{TEXT[c][:9000]}"}]}
    for t in range(4):
        try:
            req = urllib.request.Request("https://api.deepseek.com/chat/completions", data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "Authorization": "Bearer " + os.environ["DEEPSEEK_API_KEY"].strip()})
            j = json.loads(json.loads(urllib.request.urlopen(req, timeout=90).read())["choices"][0]["message"]["content"])
            return c, {"summary": str(j.get("summary", "")).strip(), "keywords": [str(k) for k in j.get("keywords", [])][:15]}
        except Exception as e:
            err = type(e).__name__; time.sleep(3 * (t + 1))
    return c, {"summary": "", "keywords": [], "error": err}

if NOTES and os.path.exists(NOTES): notes = {int(k): v for k, v in json.load(open(NOTES, encoding="utf-8")).items() if k.isdigit()}
else:
    with cf.ThreadPoolExecutor(8) as ex: notes = dict(ex.map(summarize, CH))
    print("===NOTES-BEGIN==="); print(json.dumps({str(c): notes[c] for c in CH}, ensure_ascii=False)); print("===NOTES-END===")
print("요약 없는 장:", [c for c in CH if not notes[c]["summary"]])

from sentence_transformers import SentenceTransformer
def rank_first(order, ok): return next((r + 1 for r, i in enumerate(order) if ok(i)), 9999)
for mid in MODELS:
    t0 = time.time(); enc = SentenceTransformer(mid); e5 = "e5" in mid
    def E(texts, q=False):
        return enc.encode([("query: " if q else "passage: ") + t for t in texts] if e5 else texts, normalize_embeddings=True, batch_size=8, show_progress_bar=False).astype("float32")
    def head(p):
        w = list(dict.fromkeys(who.get(p["id"], [])))[:6]
        return (f"[{p['ch']}장 · 등장: {', '.join(w)}] " if w else f"[{p['ch']}장] ") + p["text"][:1500]
    V = E([head(p) for p in P])
    S = E([f"[{c}장 요약] {notes[c]['summary']} 핵심어: {', '.join(notes[c]['keywords'])}" for c in CH])
    Q = E([g[0] for g in GOLD], q=True)
    print(f"\n## {mid} · 차원 {V.shape[1]} · 문서 임베딩 {time.time() - t0:.0f}초")
    tot = {"문단 위8 적중 질문": 0, "문단 위8 맞은 수": 0, "문단 MRR": 0, "요약 위1": 0, "요약 위2": 0, "요약 위3": 0, "섞기 위2": 0, "섞기 위3": 0}
    for (q, a, b), qv in zip(GOLD, Q):
        d = V @ qv; po = np.argsort(-d); ok = lambda i: a <= P[i]["ch"] <= b
        top8 = [i for i in po[:8]]; r1 = rank_first(po, ok)
        s = S @ qv; co = [CH[i] for i in np.argsort(-s)]; cr = rank_first(co, lambda c: a <= c <= b)
        best = {}                                                    # 장마다 가장 높은 문단 순위
        for r, i in enumerate(po): best.setdefault(P[i]["ch"], r)
        fused = sorted(CH, key=lambda c: -(1 / (60 + co.index(c)) + 1 / (60 + sorted(best, key=best.get).index(c))))
        fr = rank_first(fused, lambda c: a <= c <= b)
        n8 = sum(ok(i) for i in top8)
        tot["문단 위8 적중 질문"] += n8 > 0; tot["문단 위8 맞은 수"] += n8; tot["문단 MRR"] += 1 / r1
        tot["요약 위1"] += cr <= 1; tot["요약 위2"] += cr <= 2; tot["요약 위3"] += cr <= 3; tot["섞기 위2"] += fr <= 2; tot["섞기 위3"] += fr <= 3
        print(f"- {q[:24]} ({a}–{b}): 문단 첫 순위 {r1} · 위8 {n8}개 | 요약으로 본 장 순위 {cr} (위3: {co[:3]}) | 섞은 장 순위 {fr} (위3: {fused[:3]})")
    tot["문단 MRR"] = round(tot["문단 MRR"] / len(GOLD), 3)
    print("합계:", json.dumps(tot, ensure_ascii=False))
