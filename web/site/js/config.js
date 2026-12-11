// 시연 페이지 설정. WORKER_URL은 배포 워크플로(pages.yml)가 저장소 변수 WORKER_URL 값으로 바꿔 넣음.
export const CONFIG = {
  VERSION: 'v3',                       // 그래프 · 벡터의 판
  GRAPH: 'data/graph/',                // graph/v3/ 의 CSV (배포 때 복사)
  RAG: 'data/rag/',                    // rag/v3/ 의 청크 · 벡터 (배포 때 복사)
  WORKER_URL: '',                      // Cloudflare Worker 주소. 비어 있으면 Neo4j · 시연 모드 없이 작동
  DEEPSEEK_URL: 'https://api.deepseek.com/chat/completions',
  MODEL: 'deepseek-flash',
  // 검색에서 글자(TF-IDF) 쪽 가중치. 2026-12-10 점검(질문 10개, 위 5개): 뜻만 9/10 · 1:1 6/10 · 1:0.5 7/10 · 1:0.3 7/10 · 글자만 7/10
  // → 뜻 검색만 쓰는 0이 기본값. 임베딩 모델을 쓸 수 없을 때만 글자 검색으로 대신함
  W_SPARSE: 0,
  EMBED_MODEL: 'Xenova/multilingual-e5-small',   // rag/ 벡터를 만든 intfloat/multilingual-e5-small의 ONNX 판
  TRANSFORMERS: 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1',
};
