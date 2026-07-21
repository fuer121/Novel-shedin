export type RowInput = {
  image_name: string;
  item_description: string;
  visual_requirements: string;
  copywriting: string;
};

export type TaskStatus = 'draft' | 'running' | 'succeeded' | 'partial_failed' | 'failed';
export type ItemStatus = 'pending' | 'running' | 'succeeded' | 'failed';
export type AttemptStatus = 'pending' | 'running' | 'succeeded' | 'failed';
export type SourceType = 'file' | 'manual' | 'paste' | 'mixed' | 'single';
export type WorkflowVersion = 'legacy' | 'v2';
export type TaskPhase = 'legacy' | 'standard_pending' | 'standard_generating' | 'standard_review' | 'dimension_generating' | 'complete';
export type StandardStatus = 'pending' | 'running' | 'ready' | 'confirmed' | 'failed';

export type RoleSummary = {
  id: string;
  name: string;
  task_count: number;
  running_count: number;
  created_at: string;
  updated_at: string;
};

export type ImportPreview = {
  headers: Record<keyof RowInput, string>;
  rows: RowInput[];
  errors: string[];
  warnings: string[];
};

export type TaskSummary = {
  id: string;
  role_id: string;
  name: string;
  source_type: SourceType;
  status: TaskStatus;
  total_count: number;
  success_count: number;
  failed_count: number;
  item_name: string;
  standard_description: string;
  workflow_version: WorkflowVersion;
  phase: TaskPhase;
  active_standard_version_id: string | null;
  created_at: string;
  updated_at: string;
};

export type TaskItemView = {
  id: string;
  row_index: number;
  image_name: string;
  item_description: string;
  visual_requirements: string;
  copywriting: string;
  status: ItemStatus;
  current_attempt_id: string | null;
  image_url: string | null;
  illustration_url: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  attempts: AttemptView[];
};

export type AttemptView = {
  id: string;
  attempt_no: number;
  status: AttemptStatus;
  dify_run_id: string | null;
  source_image_url: string | null;
  image_url: string | null;
  image_mime: string | null;
  illustration_url: string | null;
  compose_status: AttemptStatus | null;
  standard_version_id: string | null;
  stale: boolean;
  error: string | null;
  duration_ms: number | null;
  created_at: string;
  updated_at: string;
};

export type StandardVersionView = {
  id: string;
  version_no: number;
  status: StandardStatus;
  dify_run_id: string | null;
  source_image_url: string | null;
  public_image_url: string | null;
  image_url: string | null;
  image_mime: string | null;
  visual_anchor: Record<string, unknown> | null;
  error: string | null;
  duration_ms: number | null;
  created_at: string;
  updated_at: string;
};

export type TaskDetail = TaskSummary & {
  items: TaskItemView[];
  standard_versions: StandardVersionView[];
};
