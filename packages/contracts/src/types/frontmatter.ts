import type {
  AssetUri,
  DocStatus,
  DocType,
  EditableMode,
  FlatYamlValue,
  IsoDateString,
  PolicyLevel,
  QualifiedId,
  QualifiedRef,
  Ring,
  Sha256,
  Visibility,
} from './primitives.js';

export interface CodeAnchor {
  readonly repo_id: string;
  readonly file: string;
  readonly symbol: string;
  readonly signature_hash?: string;
  readonly line_start?: number;
  readonly line_end?: number;
  readonly branch?: string;
}

export type PackExtensionMap = Readonly<Record<string, Readonly<Record<string, FlatYamlValue>>>>;

export interface CoreFrontmatter {
  readonly id: string;
  readonly type: DocType;
  readonly title: string;
  readonly status: DocStatus;
  readonly updated: IsoDateString;
  readonly summary: string;
  readonly created?: IsoDateString;
  readonly tags?: readonly string[];
  readonly links?: readonly QualifiedRef[];
  readonly caused_by?: readonly QualifiedRef[];
  readonly supersedes?: readonly QualifiedRef[];
  readonly visibility?: Visibility;
  readonly editable?: EditableMode;
  readonly policy_level?: PolicyLevel;
  readonly code_anchors?: readonly CodeAnchor[];
  readonly asset_refs?: readonly AssetUri[];
  readonly ext?: PackExtensionMap;
}

export interface HydratedDocument {
  readonly doc_key: QualifiedId;
  readonly mount_id: string;
  readonly ring: Ring;
  readonly rel_path: string;
  readonly zone: string;
  readonly frontmatter: CoreFrontmatter;
  readonly body: string;
  readonly sha256: Sha256;
  readonly mtime_ms: number;
  readonly size_bytes: number;
  readonly hydrated: boolean;
}
