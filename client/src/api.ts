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

export type TaskItemView = RowInput & {
  id: string;
  row_index: number;
  status: ItemStatus;
  current_attempt_id: string | null;
  image_url: string | null;
  illustration_url: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  attempts: AttemptView[];
};

export type StandardVersionView = {
  id: string;
  version_no: number;
  status: 'pending' | 'running' | 'ready' | 'confirmed' | 'failed';
  image_url: string | null;
  public_image_url: string | null;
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

export type CreateTaskPayload = {
  name: string;
  item_name: string;
  standard_description: string;
  source_type: SourceType;
  rows: RowInput[];
};

export type SystemCapabilities = {
  three_stage_ready: boolean;
  mock_mode: boolean;
  missing: string[];
};

export async function getSystemCapabilities(): Promise<SystemCapabilities> {
  return request('/api/system/capabilities');
}

export async function previewPaste(pasteText: string): Promise<ImportPreview> {
  return request('/api/import/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pasteText }),
  });
}

export async function previewFile(file: File): Promise<ImportPreview> {
  const form = new FormData();
  form.append('file', file);
  return request('/api/import/preview', { method: 'POST', body: form });
}

export async function createTask(payload: CreateTaskPayload): Promise<TaskDetail> {
  return request('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function createRoleTask(roleId: string, payload: CreateTaskPayload): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function createSingleRun(payload: { name: string; item_name: string; standard_description: string; row: RowInput }): Promise<TaskDetail> {
  return request('/api/tasks/single-run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function createRoleSingleRun(roleId: string, payload: { name: string; item_name: string; standard_description: string; row: RowInput }): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/single-run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function listTasks(): Promise<TaskSummary[]> {
  return request('/api/tasks');
}

export async function listRoleTasks(roleId: string): Promise<TaskSummary[]> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks`);
}

export async function getTask(taskId: string): Promise<TaskDetail> {
  return request(`/api/tasks/${taskId}`);
}

export async function getRoleTask(roleId: string, taskId: string): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/${taskId}`);
}

export async function runTask(taskId: string): Promise<TaskDetail> {
  return request(`/api/tasks/${taskId}/run`, { method: 'POST' });
}

export async function runRoleTask(roleId: string, taskId: string): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/${taskId}/run`, { method: 'POST' });
}

export async function regenerateItem(taskId: string, itemId: string): Promise<TaskDetail> {
  return request(`/api/tasks/${taskId}/items/${itemId}/regenerate`, { method: 'POST' });
}

export async function regenerateRoleItem(roleId: string, taskId: string, itemId: string, row?: RowInput): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/${taskId}/items/${itemId}/regenerate`, {
    method: 'POST',
    headers: row ? { 'Content-Type': 'application/json' } : undefined,
    body: row ? JSON.stringify(row) : undefined,
  });
}

export async function generateRoleStandard(roleId: string, taskId: string): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/${taskId}/standard/generate`, { method: 'POST' });
}

export async function confirmRoleStandard(roleId: string, taskId: string, versionId: string): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/${taskId}/standard/${versionId}/confirm-and-run`, { method: 'POST' });
}

export async function confirmRoleStandardOnly(roleId: string, taskId: string, versionId: string): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/${taskId}/standard/${versionId}/confirm`, { method: 'POST' });
}

export async function setRoleDimensionsAndRun(roleId: string, taskId: string, payload: { source_type: SourceType; rows: RowInput[] }): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/${taskId}/dimensions/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function recomposeRoleItem(roleId: string, taskId: string, itemId: string): Promise<TaskDetail> {
  return request(`/api/roles/${encodeURIComponent(roleId)}/tasks/${taskId}/items/${itemId}/recompose`, { method: 'POST' });
}

export async function listRoles(): Promise<RoleSummary[]> {
  return request('/api/roles');
}

export async function createRole(payload: { name: string }): Promise<RoleSummary> {
  return request('/api/roles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function renameRole(roleId: string, payload: { name: string }): Promise<RoleSummary> {
  return request(`/api/roles/${encodeURIComponent(roleId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(readError(text) || `请求失败：HTTP ${response.status}`);
  }
  return text ? JSON.parse(text) as T : (undefined as T);
}

function readError(text: string): string {
  try {
    const data = JSON.parse(text) as { message?: string | string[] };
    if (Array.isArray(data.message)) return data.message.join('；');
    return data.message || text;
  } catch {
    return text;
  }
}
