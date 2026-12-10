// 시연 페이지 설정. WORKER_URL은 배포 워크플로(pages.yml)가 저장소 변수 WORKER_URL 값으로 바꿔 넣음.
export const CONFIG = {
  VERSION: 'v3',                       // 그래프 · 벡터의 판
  GRAPH: 'data/graph/',                // graph/v3/ 의 CSV (배포 때 복사)
  RAG: 'data/rag/',                    // rag/v3/ 의 청크 · 벡터 (배포 때 복사)
  WORKER_URL: '',                      // Cloudflare Worker 주소. 비어 있으면 Neo4j · 시연 모드 없이 작동
  DEEPSEEK_URL: 'https://api.deepseek.com/chat/completions',
  MODEL: 'deepseek-flash',
  EMBED_MODEL: 'Xenova/multilingual-e5-small',   // rag/ 벡터를 만든 intfloat/multilingual-e5-small의 ONNX 판
  TRANSFORMERS: 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1',
};
