import { query } from '../../db/pool';

export interface SearchHit {
  chunk_id: string;
  document_id: string;
  filename: string;
  position: number;
  score: number;
  snippet: string;
  content: string;
}

/**
 * Tenant-scoped full-text retrieval. org_id is ALWAYS a bound parameter —
 * there is no code path that searches chunks without it.
 * Uses websearch_to_tsquery (AND semantics) first, then falls back to an OR query
 * so natural-language questions still find partial matches.
 */
export async function searchKnowledge(
  orgId: string,
  q: string,
  opts: { limit?: number; documentIds?: string[] } = {},
): Promise<SearchHit[]> {
  const limit = Math.min(20, Math.max(1, opts.limit ?? 5));
  const docFilter = opts.documentIds && opts.documentIds.length ? opts.documentIds : null;
  const run = (tsq: string, param: string) =>
    query<SearchHit>(
      `SELECT c.id AS chunk_id, c.document_id, d.filename, c.position,
              ts_rank_cd(c.tsv, ${tsq}) AS score,
              ts_headline('english', c.content, ${tsq}, 'MaxWords=35,MinWords=15,StartSel=**,StopSel=**') AS snippet,
              c.content
         FROM knowledge_chunks c
         JOIN knowledge_documents d ON d.id = c.document_id AND d.org_id = c.org_id
        WHERE c.org_id = $1 AND d.status = 'ready'
          AND c.tsv @@ ${tsq}
          AND ($3::uuid[] IS NULL OR c.document_id = ANY($3::uuid[]))
        ORDER BY score DESC, c.position ASC
        LIMIT $4`,
      [orgId, param, docFilter, limit],
    );

  let hits = await run(`websearch_to_tsquery('english', $2)`, q);
  if (hits.length === 0) {
    const terms = (q.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).slice(0, 12);
    if (terms.length) hits = await run(`to_tsquery('english', $2)`, terms.join(' | '));
  }
  return hits.map((h) => ({ ...h, score: Math.round(Number(h.score) * 10000) / 10000 }));
}
