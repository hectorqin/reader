import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AppContext } from '../http/context.ts';
import type { AssetPayload, ContentItem, Manifest } from '../indexer/formats/index.ts';
import { FilePublications } from '../publications/files.ts';
import { BookViewModes } from './book-view-modes.ts';
import { BookReviewService } from './book-reviews.ts';
import { NotesLibraryService } from './notes-library.ts';
import { ReadingOverrideService } from './reading-overrides.ts';
import { searchBookPage, sectionReadableText } from './book-search.ts';
import { AiCompanionService, COMPANION_ENTITY_CATEGORIES, type CompanionEntityCategory } from './ai-companion.ts';
import { LibraryFtsService } from './library-fts.ts';
import { BusinessSettingsReader } from './business-settings.ts';
import type { ReadingState } from './shelf.ts';
import type { McpPrincipal } from './mcp-credentials.ts';
import { AppError, badRequest, forbidden } from '../lib/errors.ts';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
const DEFAULT_PASSAGE_LIMIT = 4000;
const MAX_PASSAGE_LIMIT = 12_000;
const MAX_TOC_LIMIT = 200;

/**
 * The server's own version, read from `package.json` (`../../package.json` both from
 * `src/services/` under tsx and from `dist/services/` in the image, where it sits in `/app`).
 */
export const SERVER_VERSION: string = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      version?: unknown;
    };
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  write?: boolean;
}

const TOOLS: readonly McpToolDef[] = [
  {
    name: 'search_books',
    description:
      "Search the user's bookshelf by title, author, tag or reading status. Returns compact metadata and reading progress.",
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Keyword matched against title or author' },
        author: { type: 'string', description: 'Filter by author' },
        tag: { type: 'string', description: 'Filter by tag' },
        status: { type: 'string', enum: ['reading', 'want', 'finished'], description: 'Filter by reading status' },
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
  {
    name: 'get_book_detail',
    description: "Get one book's details, current reading progress and the user's review.",
    inputSchema: {
      type: 'object',
      required: ['bookId'],
      properties: {
        bookId: { type: 'string', description: 'Book ID' },
      },
    },
  },
  {
    name: 'get_book_toc',
    description: 'Get the table of contents (section index and title), paginated for very long books and web serials.',
    inputSchema: {
      type: 'object',
      required: ['bookId'],
      properties: {
        bookId: { type: 'string', description: 'Book ID' },
        offset: { type: 'integer', minimum: 0, default: 0 },
        limit: { type: 'integer', minimum: 1, maximum: MAX_TOC_LIMIT, default: 100 },
      },
    },
  },
  {
    name: 'read_passage',
    description:
      'Read book text by section index and character offset, in slices. Set respectProgress to refuse sections beyond the current reading position.',
    inputSchema: {
      type: 'object',
      required: ['bookId', 'sectionIndex'],
      properties: {
        bookId: { type: 'string', description: 'Book ID' },
        sectionIndex: { type: 'integer', minimum: 0, description: 'Zero-based section index (from get_book_toc)' },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Character offset within the section' },
        limit: {
          type: 'integer',
          minimum: 100,
          maximum: MAX_PASSAGE_LIMIT,
          default: DEFAULT_PASSAGE_LIMIT,
          description: 'Maximum number of characters to return',
        },
        respectProgress: {
          type: 'boolean',
          default: false,
          description: 'When true, refuse sections beyond the current reading position (spoiler guard)',
        },
      },
    },
  },
  {
    name: 'search_book_content',
    description:
      'Search the text of one book. Returns matching sections with context excerpts. Set respectProgress to search only sections already read.',
    inputSchema: {
      type: 'object',
      required: ['bookId', 'query'],
      properties: {
        bookId: { type: 'string', description: 'Book ID' },
        query: { type: 'string', minLength: 1, maxLength: 200, description: 'Search query' },
        cursor: { type: 'string', description: 'nextCursor returned by the previous page' },
        respectProgress: {
          type: 'boolean',
          default: false,
          description: 'When true, search only sections the user has already read (spoiler guard)',
        },
      },
    },
  },
  {
    name: 'get_notes',
    description: 'Query notes, highlights and bookmarks by book, keyword, type or tag.',
    inputSchema: {
      type: 'object',
      properties: {
        bookId: { type: 'string', description: 'Optional: limit to one book' },
        q: { type: 'string', description: 'Optional: keyword matched against quoted text, comment or book title' },
        type: { type: 'string', enum: ['note', 'highlight', 'bookmark'], description: 'Note type' },
        tag: { type: 'string', description: 'Filter by tag' },
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
      },
    },
  },
  {
    name: 'export_notes_markdown',
    description: 'Export matching highlights, notes and reviews as structured Markdown (suitable for Obsidian/Logseq).',
    inputSchema: {
      type: 'object',
      properties: {
        bookId: { type: 'string', description: 'Optional: limit to one book' },
        q: { type: 'string', description: 'Optional keyword filter' },
        tag: { type: 'string', description: 'Optional tag filter' },
      },
    },
  },
  {
    name: 'search_library_content',
    description:
      'Full-text search of passages across the library (lazily built SQLite FTS5 index). Supports limiting to a set of books and a respectProgress spoiler boundary.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 200, description: 'Search query' },
        bookIds: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 50,
          description: 'Optional: book IDs to search within',
        },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
        autoIndex: {
          type: 'boolean',
          default: true,
          description: 'Build the FTS5 index on demand for shelf books not indexed yet',
        },
        respectProgress: {
          type: 'boolean',
          default: false,
          description: "When true, return only hits before each book's reading position (spoiler guard)",
        },
      },
    },
  },
  {
    name: 'get_spoiler_free_companion',
    description:
      "Get the cached spoiler-free recap, character relationship graph and open plot threads for a book, up to the user's current reading position.",
    inputSchema: {
      type: 'object',
      required: ['bookId'],
      properties: {
        bookId: { type: 'string', description: 'Book ID' },
      },
    },
  },
  {
    name: 'lookup_book_glossary',
    description:
      "Spoiler-free in-book glossary: look up entries by name, alias or category (character, item, place, organization, term) up to the user's current reading position, with how each evolved. No extra LLM calls.",
    inputSchema: {
      type: 'object',
      required: ['bookId'],
      properties: {
        bookId: { type: 'string', description: 'Book ID' },
        query: { type: 'string', description: 'Optional: match name, alias or description' },
        category: {
          type: 'string',
          enum: ['character', 'item', 'place', 'organization', 'term'],
          description: 'Optional: filter by entry category',
        },
      },
    },
  },
  {
    name: 'append_note',
    description: 'Add a note or highlight to a book; it syncs to all devices. Requires a write-scope credential.',
    write: true,
    inputSchema: {
      type: 'object',
      required: ['bookId', 'comment'],
      properties: {
        bookId: { type: 'string', description: 'Book ID' },
        type: { type: 'string', enum: ['note', 'highlight'], default: 'note' },
        text: { type: 'string', description: 'Optional: quoted text from the book' },
        comment: { type: 'string', minLength: 1, description: 'Note or comment text' },
        chapterTitle: { type: 'string', description: 'Optional: chapter title' },
        locator: { type: 'string', description: 'Optional: locator anchor (r1: or rt1:)' },
        color: { type: 'string', description: 'Optional: highlight color' },
        tags: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'Optional list of tags' },
      },
    },
  },
];

/**
 * Extracts a section identifier from a client locator (`r1:`, `rt1:`, legacy `section:offset`,
 * or bare section id) and maps it onto the book's ordered manifest items.
 *
 * Shared by MCP spoiler protection and Step 2 spoiler-free AI companion.
 */
export function resolveProgressSectionIndex(
  locator: string,
  percentage: number,
  items: readonly ContentItem[],
): number | null {
  if (!items.length) return null;
  const matchSection = (sectionId: string): number => {
    const clean = sectionId.replace(/^xhtml:/, '');
    return items.findIndex(
      (item) =>
        item.href === sectionId ||
        item.id === sectionId ||
        item.href.replace(/^xhtml:/, '') === clean ||
        item.id.replace(/^xhtml:/, '') === clean,
    );
  };

  if (locator) {
    if (locator.startsWith('r1:')) {
      const rest = locator.slice(3);
      const sep = rest.indexOf(':');
      if (sep !== -1) {
        const idx = matchSection(rest.slice(sep + 1));
        if (idx >= 0) return idx;
      }
    } else if (locator.startsWith('rt1:')) {
      try {
        const parsed = JSON.parse(locator.slice(4)) as { sectionId?: unknown };
        if (typeof parsed.sectionId === 'string') {
          const idx = matchSection(parsed.sectionId);
          if (idx >= 0) return idx;
        }
      } catch {
        // Fall through to percentage fallback.
      }
    } else {
      const exact = matchSection(locator);
      if (exact >= 0) return exact;
      const legacy = /^([^:]+):(-?[\d.]+)$/.exec(locator);
      if (legacy) {
        const idx = matchSection(legacy[1]!);
        if (idx >= 0) return idx;
      }
      const page = Number.parseInt(locator, 10);
      if (Number.isSafeInteger(page) && page >= 0 && page < items.length) return page;
    }
  }

  if (Number.isFinite(percentage) && percentage > 0) {
    return Math.min(items.length - 1, Math.max(0, Math.floor(percentage * items.length)));
  }
  return null;
}

export class McpService {
  private readonly notes: NotesLibraryService;
  private readonly reviews: BookReviewService;

  constructor(private readonly ctx: AppContext) {
    this.notes = new NotesLibraryService(ctx.db, ctx.shelf);
    this.reviews = new BookReviewService(ctx.db);
  }

  async handle(principal: McpPrincipal, request: JsonRpcRequest, signal: AbortSignal): Promise<JsonRpcResponse | null> {
    const id = request.id ?? null;
    const isNotification = request.id === undefined;

    if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid JSON-RPC request' } };
    }

    if (request.method === 'notifications/initialized' || request.method === 'notifications/cancelled') {
      return null;
    }

    try {
      const result = await this.dispatch(principal, request.method, request.params ?? {}, signal);
      return isNotification ? null : { jsonrpc: '2.0', id, result };
    } catch (error) {
      if (isNotification) return null;
      if (error instanceof JsonRpcMethodError) {
        return { jsonrpc: '2.0', id, error: { code: error.code, message: error.message } };
      }
      const message = error instanceof Error ? error.message : 'Internal error';
      const code = error instanceof AppError && error.statusCode === 400 ? -32602 : -32603;
      return { jsonrpc: '2.0', id, error: { code, message } };
    }
  }

  private async dispatch(
    principal: McpPrincipal,
    method: string,
    params: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: { name: 'reader-pro', version: SERVER_VERSION },
        };
      case 'ping':
        return {};
      case 'resources/list':
        return {
          resources: [
            {
              uri: 'reader://library/recent',
              name: 'Recent Reading & Notes',
              description: 'Books currently being read, their reading progress, and the 20 most recent notes.',
              mimeType: 'application/json',
            },
          ],
        };
      case 'resources/read':
        return this.readResource(principal.userId, String(params.uri ?? ''));
      case 'prompts/list':
        return {
          prompts: [
            {
              name: 'review_book_notes',
              description:
                "Organize a book's highlights, notes and review into structured Markdown reading notes with quotations.",
              arguments: [{ name: 'bookId', description: 'Book ID', required: true }],
            },
          ],
        };
      case 'prompts/get':
        return this.getPrompt(
          principal.userId,
          String(params.name ?? ''),
          (params.arguments ?? {}) as Record<string, unknown>,
        );
      case 'tools/list':
        return {
          tools: TOOLS.filter((tool) => !tool.write || principal.scope === 'write').map(
            ({ name, description, inputSchema }) => ({ name, description, inputSchema }),
          ),
        };
      case 'tools/call':
        return this.callTool(
          principal,
          String(params.name ?? ''),
          (params.arguments ?? {}) as Record<string, unknown>,
          signal,
        );
      default:
        throw new JsonRpcMethodError(-32601, `Method not found: ${method}`);
    }
  }

  private readResource(userId: string, uri: string) {
    if (uri !== 'reader://library/recent') {
      throw new JsonRpcMethodError(-32602, `Unknown resource URI: ${uri}`);
    }
    const recentBooks = this.ctx.sync.recentlyRead(userId, 15).map((item) => ({
      bookId: item.id,
      title: item.title,
      author: item.author,
      format: item.format,
      percentage: item.percentage,
      chapterTitle: item.chapterTitle,
      lastReadAt: item.lastReadAt,
    }));
    const recentNotes = this.notes.list(userId, { page: 1, pageSize: 20 }).items;
    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({ recentBooks, recentNotes }, null, 2),
        },
      ],
    };
  }

  private getPrompt(userId: string, name: string, args: Record<string, unknown>) {
    if (name !== 'review_book_notes') {
      throw new JsonRpcMethodError(-32602, `Unknown prompt: ${name}`);
    }
    const bookId = requireString(args.bookId, 'bookId');
    const book = this.ctx.shelf.getVisible(userId, bookId);
    const exported = this.notes.export(userId, { bookId, format: 'markdown' });
    return {
      description: `Reading notes for "${book.title}"`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Please organize my highlights, notes and review of "${book.title}"${book.author ? ` by ${book.author}` : ''} into well-structured Markdown reading notes that keep the key quotations from the book.`,
              '',
              exported.content || '(This book has no notes or review yet.)',
            ].join('\n'),
          },
        },
      ],
    };
  }

  private async callTool(
    principal: McpPrincipal,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
    const def = TOOLS.find((t) => t.name === name);
    if (!def) throw new JsonRpcMethodError(-32602, `Unknown tool: ${name}`);
    if (def.write && principal.scope !== 'write') {
      return toolError(
        'This MCP credential is read-only (read scope) and cannot write; create a credential with write scope.',
      );
    }

    try {
      const payload = await this.executeTool(principal.userId, name, args, signal);
      return {
        content: [
          {
            type: 'text',
            text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
          },
        ],
      };
    } catch (error) {
      if (error instanceof AppError) {
        return toolError(`${error.code}: ${error.message}`);
      }
      return toolError(error instanceof Error ? error.message : 'Tool execution failed');
    }
  }

  private async executeTool(
    userId: string,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    switch (name) {
      case 'search_books': {
        const page = clampInt(args.page, 1, 1, 10000);
        const pageSize = clampInt(args.pageSize, 20, 1, 50);
        const result = this.ctx.shelf.list(userId, {
          ...(typeof args.search === 'string' && args.search.trim() ? { search: args.search.trim() } : {}),
          ...(typeof args.author === 'string' && args.author.trim() ? { author: args.author.trim() } : {}),
          ...(typeof args.tag === 'string' && args.tag.trim() ? { tag: args.tag.trim() } : {}),
          ...(typeof args.status === 'string' && args.status ? { status: args.status as ReadingState } : {}),
          page,
          pageSize,
        });
        return {
          total: result.total,
          page: result.page,
          pageSize: result.pageSize,
          items: result.items.map((book) => {
            const progress = this.ctx.sync.progressFor(userId, book.id);
            return {
              bookId: book.id,
              title: book.title,
              author: book.author,
              format: book.format,
              series: book.series || undefined,
              tags: book.tags,
              readingState: book.readingState ?? undefined,
              percentage: progress?.percentage ?? 0,
              chapterTitle: progress?.chapterTitle || undefined,
            };
          }),
        };
      }

      case 'get_book_detail': {
        const bookId = requireString(args.bookId, 'bookId');
        const book = this.ctx.shelf.getVisible(userId, bookId);
        const progress = this.ctx.sync.progressFor(userId, bookId);
        const review = this.reviews.get(userId, bookId);
        return {
          book: {
            bookId: book.id,
            title: book.title,
            author: book.author,
            publisher: book.publisher,
            language: book.language,
            description: book.description,
            series: book.series,
            seriesIndex: book.seriesIndex,
            tags: book.tags,
            format: book.format,
            pageCount: book.pageCount,
          },
          progress,
          review: review?.body ?? null,
        };
      }

      case 'get_book_toc': {
        const bookId = requireString(args.bookId, 'bookId');
        const offset = clampInt(args.offset, 0, 0, 1_000_000);
        const limit = clampInt(args.limit, 100, 1, MAX_TOC_LIMIT);
        const { book, manifest } = await this.loadManifest(userId, bookId);
        const progress = this.ctx.sync.progressFor(userId, bookId);
        const currentSectionIndex = progress
          ? resolveProgressSectionIndex(progress.locator, progress.percentage, manifest.items)
          : null;
        return {
          bookId,
          title: book.title,
          total: manifest.items.length,
          offset,
          limit,
          currentSectionIndex,
          items: manifest.items.slice(offset, offset + limit).map((item, idx) => ({
            sectionIndex: offset + idx,
            title: item.title,
            href: item.href,
            ...(item.volume ? { volume: item.volume } : {}),
          })),
        };
      }

      case 'read_passage': {
        const bookId = requireString(args.bookId, 'bookId');
        const sectionIndex = requireInt(args.sectionIndex, 'sectionIndex', 0, 1_000_000);
        const offset = clampInt(args.offset, 0, 0, 10_000_000);
        const limit = clampInt(args.limit, DEFAULT_PASSAGE_LIMIT, 100, MAX_PASSAGE_LIMIT);
        const respectProgress = args.respectProgress === true;

        const { book, manifest } = await this.loadManifest(userId, bookId);
        if (!['text', 'reflowable'].includes(manifest.kind)) {
          throw badRequest('Plain-text reading is not supported for this format', 'UNSUPPORTED_FORMAT');
        }
        if (sectionIndex >= manifest.items.length) {
          throw badRequest(`Section index out of range (${manifest.items.length} sections)`);
        }

        if (respectProgress) {
          const maxIndex = this.requireProgressCap(userId, bookId, manifest);
          if (sectionIndex > maxIndex) {
            throw forbidden(
              `Spoiler guard is on: reading progress is at section ${maxIndex + 1} (sectionIndex=${maxIndex}); section ${sectionIndex + 1} cannot be read.`,
              'SPOILER_GUARD',
            );
          }
        }

        const item = manifest.items[sectionIndex]!;
        const overrides = new ReadingOverrideService(this.ctx.db).get(userId, bookId);
        const text = await this.loadSectionText(userId, bookId, book.format, item, overrides);
        const slice = text.slice(offset, offset + limit);
        const nextOffset = offset + slice.length;
        return {
          bookId,
          title: book.title,
          sectionIndex,
          chapterTitle: item.title,
          totalLength: text.length,
          offset,
          nextOffset: nextOffset < text.length ? nextOffset : null,
          hasMore: nextOffset < text.length,
          text: slice,
        };
      }

      case 'search_book_content': {
        const bookId = requireString(args.bookId, 'bookId');
        const query = requireString(args.query, 'query');
        const cursor = typeof args.cursor === 'string' && args.cursor ? args.cursor : undefined;
        const respectProgress = args.respectProgress === true;

        const { book, manifest } = await this.loadManifest(userId, bookId);
        if (!['text', 'reflowable'].includes(manifest.kind)) {
          throw badRequest('Text search is not supported for this format', 'UNSUPPORTED_FORMAT');
        }

        let effectiveManifest = manifest;
        let maxSectionIndex: number | null = null;
        if (respectProgress) {
          maxSectionIndex = this.requireProgressCap(userId, bookId, manifest);
          effectiveManifest = {
            ...manifest,
            items: manifest.items.slice(0, maxSectionIndex + 1),
            total: maxSectionIndex + 1,
          };
        }

        const overrides = new ReadingOverrideService(this.ctx.db).get(userId, bookId);
        const isChapters = this.ctx.sources?.chapters.has(bookId) ?? false;
        const files = new FilePublications(this.ctx.db, this.ctx.config);
        const handler = isChapters ? null : files.handler(book.format);

        const result = await searchBookPage(
          effectiveManifest,
          query,
          cursor,
          overrides,
          async (item) => {
            if (isChapters) return this.loadCachedChapterPayload(bookId, item);
            if (!handler) throw badRequest('Text search is not supported for this format', 'UNSUPPORTED_FORMAT');
            const ref =
              item.resourceRef ??
              (item.format === 'html' && item.href.startsWith('chapter:')
                ? item.href.replace('chapter:', 'chapter-full:')
                : item.href);
            return handler.asset({ ...files.context(bookId), bookId }, { ref });
          },
          signal,
          8,
        );

        const sectionIndexByHref = new Map(effectiveManifest.items.map((item, idx) => [item.href, idx]));
        return {
          bookId,
          title: book.title,
          ...(maxSectionIndex !== null ? { maxSectionIndex } : {}),
          scanned: result.scanned,
          total: result.total,
          limited: result.limited,
          nextCursor: result.nextCursor ?? null,
          hits: result.hits.map((hit) => ({
            sectionIndex: sectionIndexByHref.get(hit.anchor.sectionId) ?? null,
            title: hit.title,
            excerpt: hit.excerpt,
            start: hit.anchor.start,
          })),
        };
      }

      case 'get_notes': {
        return this.notes.list(userId, {
          ...(typeof args.bookId === 'string' && args.bookId ? { bookId: args.bookId } : {}),
          ...(typeof args.q === 'string' && args.q ? { q: args.q } : {}),
          ...(typeof args.type === 'string' && args.type ? { type: args.type } : {}),
          ...(typeof args.tag === 'string' && args.tag ? { tag: args.tag } : {}),
          page: clampInt(args.page, 1, 1, 10000),
          pageSize: clampInt(args.pageSize, 30, 1, 100),
        });
      }

      case 'export_notes_markdown': {
        const exported = this.notes.export(userId, {
          ...(typeof args.bookId === 'string' && args.bookId ? { bookId: args.bookId } : {}),
          ...(typeof args.q === 'string' && args.q ? { q: args.q } : {}),
          ...(typeof args.tag === 'string' && args.tag ? { tag: args.tag } : {}),
          format: 'markdown',
        });
        return {
          filename: exported.filename,
          noteCount: exported.count,
          reviewCount: exported.reviews,
          markdown: exported.content,
        };
      }

      case 'search_library_content': {
        const query = requireString(args.query, 'query');
        const bookIds = Array.isArray(args.bookIds)
          ? args.bookIds.filter((id): id is string => typeof id === 'string' && !!id.trim())
          : undefined;
        const fts = new LibraryFtsService(this.ctx);
        return fts.search(userId, query, {
          ...(bookIds?.length ? { bookIds } : {}),
          limit: clampInt(args.limit, 20, 1, 50),
          autoIndex: args.autoIndex !== false,
          respectProgress: args.respectProgress === true,
        });
      }

      case 'get_spoiler_free_companion': {
        const bookId = requireString(args.bookId, 'bookId');
        const companion = new AiCompanionService(this.ctx, () => new BusinessSettingsReader(this.ctx.db).read('ai'));
        return companion.readCachedSnapshot(userId, bookId);
      }

      case 'lookup_book_glossary': {
        const bookId = requireString(args.bookId, 'bookId');
        const rawCategory = typeof args.category === 'string' ? args.category.trim() : '';
        if (rawCategory && !(COMPANION_ENTITY_CATEGORIES as readonly string[]).includes(rawCategory)) {
          throw badRequest('Invalid glossary category');
        }
        const companion = new AiCompanionService(this.ctx, () => new BusinessSettingsReader(this.ctx.db).read('ai'));
        return companion.lookupGlossary(userId, bookId, {
          ...(typeof args.query === 'string' && args.query.trim() ? { query: args.query.trim() } : {}),
          ...(rawCategory ? { category: rawCategory as CompanionEntityCategory } : {}),
        });
      }

      case 'append_note': {
        const bookId = requireString(args.bookId, 'bookId');
        const comment = requireString(args.comment, 'comment');
        const type = args.type === 'highlight' ? 'highlight' : 'note';
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        const chapterTitle = typeof args.chapterTitle === 'string' ? args.chapterTitle.trim() : '';
        const locator = typeof args.locator === 'string' ? args.locator.trim() : '';
        const color = typeof args.color === 'string' ? args.color.trim() : '';
        const tags = Array.isArray(args.tags) ? args.tags.filter((t): t is string => typeof t === 'string') : [];

        // Ensure the user can see this book before attaching a note to it.
        const book = this.ctx.shelf.getVisible(userId, bookId);
        const id = randomUUID();
        const updatedAt = Date.now();
        const result = this.ctx.sync.push(userId, {
          notes: [
            {
              id,
              bookId,
              type,
              locator,
              text,
              comment,
              color,
              ...(chapterTitle ? { chapterTitle } : {}),
              ...(tags.length ? { tags } : {}),
              updatedAt,
              deleted: false,
            },
          ],
        });
        if (result.accepted !== 1) {
          throw badRequest('Note was rejected; check the arguments');
        }
        return { id, bookId, bookTitle: book.title, type, updatedAt, synced: true };
      }

      default:
        throw new JsonRpcMethodError(-32602, `Unknown tool: ${name}`);
    }
  }

  private async loadManifest(userId: string, bookId: string) {
    const book = this.ctx.shelf.getVisible(userId, bookId);
    let manifest: Manifest | null = null;
    if (this.ctx.sources?.chapters.has(bookId)) {
      manifest = this.ctx.sources.chapters.manifest(userId, bookId);
    } else {
      const files = new FilePublications(this.ctx.db, this.ctx.config);
      const handler = files.handler(book.format);
      if (handler) {
        const base = { ...files.context(bookId), bookId };
        const context =
          book.format === 'pdf'
            ? { ...base, variant: new BookViewModes(this.ctx.db).get(userId, bookId).pdfMode }
            : base;
        manifest = await handler.manifest(context);
      }
    }
    if (!manifest) throw badRequest(`Format ${book.format} does not support section reading`, 'UNSUPPORTED_FORMAT');
    return { book, manifest };
  }

  private requireProgressCap(userId: string, bookId: string, manifest: Manifest): number {
    const progress = this.ctx.sync.progressFor(userId, bookId);
    if (!progress) {
      throw forbidden(
        'Spoiler guard is on: no reading progress is recorded for this book yet; open it in the reader first.',
        'SPOILER_GUARD',
      );
    }
    const maxIndex = resolveProgressSectionIndex(progress.locator, progress.percentage, manifest.items);
    if (maxIndex === null) {
      throw forbidden(
        'Spoiler guard is on: the section of the current reading position could not be resolved.',
        'SPOILER_GUARD',
      );
    }
    return maxIndex;
  }

  private async loadSectionText(
    userId: string,
    bookId: string,
    format: string,
    item: ContentItem,
    overrides: ReturnType<ReadingOverrideService['get']>,
  ): Promise<string> {
    const isChapters = this.ctx.sources?.chapters.has(bookId) ?? false;
    let payload: AssetPayload | undefined;
    try {
      if (isChapters) {
        payload = this.loadCachedChapterPayload(bookId, item);
      } else {
        const files = new FilePublications(this.ctx.db, this.ctx.config);
        const handler = files.handler(format);
        if (!handler) throw badRequest(`Format ${format} does not support text reading`, 'UNSUPPORTED_FORMAT');
        const ref =
          item.resourceRef ??
          (item.format === 'html' && item.href.startsWith('chapter:')
            ? item.href.replace('chapter:', 'chapter-full:')
            : item.href);
        payload = await handler.asset({ ...files.context(bookId), bookId }, { ref });
      }
      if (!payload.data || payload.data.length > 8 * 1024 * 1024) {
        throw badRequest('Section content is too large or unavailable', 'CHAPTER_UNAVAILABLE');
      }
      const raw = payload.data.toString('utf8');
      return sectionReadableText(raw, payload.contentType, item.href, overrides);
    } finally {
      payload?.stream?.destroy();
    }
  }

  /**
   * Reads only locally cached chapter text for remote chapter publications so an
   * autonomous MCP agent can never trigger upstream scraping traffic.
   */
  private loadCachedChapterPayload(bookId: string, item: ContentItem): AssetPayload {
    const ref = item.resourceRef ?? '';
    const match = /^chapter-resource:([^:]+):([^:]+)$/.exec(ref);
    if (!match)
      throw badRequest('This section is not cached locally yet; open it in the reader first', 'CHAPTER_NOT_CACHED');
    const row = this.ctx.db.get<{ media_type: string; body: string | null }>(
      'SELECT media_type, body FROM chapter_resources WHERE book_id = ? AND revision = ? AND chapter_id = ?',
      bookId,
      match[1]!,
      match[2]!,
    );
    if (!row || row.body === null) {
      throw badRequest('This section is not cached locally yet; open it in the reader first', 'CHAPTER_NOT_CACHED');
    }
    return {
      data: Buffer.from(row.body, 'utf8'),
      contentType: row.media_type || 'text/plain; charset=utf-8',
    };
  }
}

class JsonRpcMethodError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function toolError(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true };
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw badRequest(`${field} is required`);
  return value.trim();
}

function requireInt(value: unknown, field: string, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw badRequest(`${field} must be an integer between ${min} and ${max}`);
  }
  return num;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const num = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}
