import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowRight,
  ArrowClockwise,
  Check,
  ClockCounterClockwise,
  FileArrowUp,
  ImageSquare,
  Images,
  MagicWand,
  PencilSimple,
  Play,
  Plus,
  Table,
  Trash,
  UserPlus,
  Users,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  createRole,
  createRoleSingleRun,
  createRoleTask,
  confirmRoleStandard,
  confirmRoleStandardOnly,
  generateRoleStandard,
  getSystemCapabilities,
  getRoleTask,
  listRoleTasks,
  listRoles,
  previewFile,
  recomposeRoleItem,
  regenerateRoleItem,
  renameRole,
  runRoleTask,
  setRoleDimensionsAndRun,
  type RoleSummary,
  type RowInput,
  type SourceType,
  type SystemCapabilities,
  type TaskDetail,
  type TaskItemView,
  type TaskStatus,
  type TaskSummary,
} from './api';
import { appendDimensionDrafts, dimensionSource, isDuplicateDimension, type DimensionDraft } from './dimension-drafts';

type Mode = 'batch' | 'single';

const EMPTY_ROW: RowInput = {
  image_name: '',
  item_description: '',
  visual_requirements: '',
  copywriting: '',
};

const ROLE_STORAGE_KEY = 'jianlai-active-role-id';
const spring = { type: 'spring', stiffness: 120, damping: 22 } as const;

export function App() {
  const [roles, setRoles] = useState<RoleSummary[]>([]);
  const [activeRole, setActiveRole] = useState<RoleSummary | null>(null);
  const [mode, setMode] = useState<Mode>('batch');
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [activeTask, setActiveTask] = useState<TaskDetail | null>(null);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [regenerateItem, setRegenerateItem] = useState<TaskItemView | null>(null);
  const [batchStandardDescription, setBatchStandardDescription] = useState('');
  const [singleItemName, setSingleItemName] = useState('老龙袍');
  const [singleStandardDescription, setSingleStandardDescription] = useState('黑金色中式修仙法袍，宽袍大袖，交领层叠，玄墨丝绸质感，暗金滚边，袍面绣有九条云海金龙。');
  const [dimensionDrafts, setDimensionDrafts] = useState<DimensionDraft[]>([]);
  const [dimensionHeaders, setDimensionHeaders] = useState<Record<keyof RowInput, string>>({
    image_name: '图片名称',
    item_description: '主体描述',
    visual_requirements: '画面要求',
    copywriting: '文案',
  });
  const [dimensionIssues, setDimensionIssues] = useState<string[]>([]);
  const [singleRow, setSingleRow] = useState<RowInput>({
    image_name: '基础信息',
    item_description: '黑金色中式修仙法袍，宽袍大袖，交领层叠，暗金滚边',
    visual_requirements: '完整居中展示主体，背景为淡墨山水和云海，不要人物',
    copywriting: '老龙袍源自远古龙族遗留的护身法衣，通体承载龙气与水运。',
  });
  const [message, setMessage] = useState('');
  const [roleMessage, setRoleMessage] = useState('');
  const [newRoleName, setNewRoleName] = useState('');
  const [busy, setBusy] = useState(false);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);

  const displayedTask = useMemo(() => (activeTask && matchesMode(activeTask.source_type, mode) ? activeTask : null), [activeTask, mode]);
  const selectedItem = useMemo(
    () => displayedTask?.items.find((item) => item.id === selectedItemId) || displayedTask?.items[0] || null,
    [displayedTask, selectedItemId],
  );
  const hasRunningTask = tasks.some((task) => task.status === 'running') || activeTask?.status === 'running';
  const runningCount = tasks.filter((task) => task.status === 'running').length;

  useEffect(() => {
    void bootstrapRoles();
  }, []);

  useEffect(() => {
    if (!hasRunningTask) return;
    const timer = window.setInterval(() => void refreshCurrent(), 1800);
    return () => window.clearInterval(timer);
  }, [hasRunningTask, activeTask?.id]);

  useEffect(() => {
    setMessage('');
  }, [mode]);

  useEffect(() => {
    if (!activeRole) return;
    if (activeTask && matchesMode(activeTask.source_type, mode)) return;
    const nextTask = tasks.find((task) => matchesMode(task.source_type, mode));
    if (nextTask && nextTask.id !== activeTask?.id) void loadTask(nextTask.id, false);
  }, [mode, tasks, activeTask?.id, activeRole?.id]);

  async function bootstrapRoles() {
    try {
      const [nextRoles, nextCapabilities] = await Promise.all([listRoles(), getSystemCapabilities()]);
      setCapabilities(nextCapabilities);
      setRoles(nextRoles);
      const queryRoleId = new URLSearchParams(window.location.search).get('role');
      const savedRoleId = window.localStorage.getItem(ROLE_STORAGE_KEY);
      const roleId = queryRoleId || savedRoleId;
      if (!roleId) return;
      const role = nextRoles.find((item) => item.id === roleId);
      if (!role) {
        window.localStorage.removeItem(ROLE_STORAGE_KEY);
        setRoleMessage('角色不存在，请重新选择');
        clearRoleUrl();
        return;
      }
      await activateRole(role);
    } catch (error) {
      setRoleMessage(error instanceof Error ? error.message : '角色加载失败');
    }
  }

  async function refreshTasks(nextActiveId?: string, roleId = activeRole?.id) {
    if (!roleId) return;
    const nextTasks = await listRoleTasks(roleId);
    setTasks(nextTasks);
    const taskId = nextActiveId || activeTask?.id;
    if (taskId) await loadTask(taskId, false, roleId);
  }

  async function refreshCurrent() {
    if (!activeRole) return;
    if (activeTask?.id) await loadTask(activeTask.id, false, activeRole.id);
    setTasks(await listRoleTasks(activeRole.id));
    setRoles(await listRoles());
  }

  async function loadTask(taskId: string, clearSelection = true, roleId = activeRole?.id) {
    if (!roleId) return;
    const detail = await getRoleTask(roleId, taskId);
    setActiveTask(detail);
    if (detail.source_type === 'single') setMode('single');
    if (detail.source_type !== 'single') setMode('batch');
    if (clearSelection) setSelectedItemId(detail.items[0]?.id || '');
  }

  async function activateRole(role: RoleSummary) {
    setActiveRole(role);
    setRoleMessage('');
    setMessage('');
    setRoleUrl(role.id);
    window.localStorage.setItem(ROLE_STORAGE_KEY, role.id);
    const nextTasks = await listRoleTasks(role.id);
    setTasks(nextTasks);
    const nextTask = nextTasks.find((task) => matchesMode(task.source_type, mode)) || nextTasks[0];
    if (nextTask) {
      await loadTask(nextTask.id, true, role.id);
    } else {
      setActiveTask(null);
      setSelectedItemId('');
    }
  }

  function clearActiveRole() {
    setActiveRole(null);
    setTasks([]);
    setActiveTask(null);
    setSelectedItemId('');
    setMessage('');
    window.localStorage.removeItem(ROLE_STORAGE_KEY);
    clearRoleUrl();
    void listRoles().then(setRoles).catch((error) => setRoleMessage(error instanceof Error ? error.message : '角色加载失败'));
  }

  async function handleCreateRole() {
    const name = newRoleName.trim();
    if (!name) {
      setRoleMessage('请填写角色名称');
      return;
    }
    setBusy(true);
    setRoleMessage('');
    try {
      const created = await createRole({ name });
      setNewRoleName('');
      setRoles(await listRoles());
      await activateRole(created);
    } catch (error) {
      setRoleMessage(error instanceof Error ? error.message : '创建角色失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameRole(role: RoleSummary, name: string) {
    setBusy(true);
    setRoleMessage('');
    try {
      const renamed = await renameRole(role.id, { name });
      const nextRoles = await listRoles();
      setRoles(nextRoles);
      if (activeRole?.id === renamed.id) setActiveRole(renamed);
    } catch (error) {
      setRoleMessage(error instanceof Error ? error.message : '重命名失败');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewFile(file?: File | null) {
    if (!file) return;
    await withBusy(async () => {
      const parsed = await previewFile(file);
      let duplicateCount = 0;
      setDimensionDrafts((current) => {
        const merged = appendDimensionDrafts(current, parsed.rows, 'file');
        duplicateCount = merged.duplicateCount;
        return merged.drafts;
      });
      setDimensionHeaders(parsed.headers);
      setDimensionIssues([...parsed.errors, ...parsed.warnings]);
      setMessage(duplicateCount ? `文件已解析，已跳过 ${duplicateCount} 条重复维度` : '文件已解析，确认维度后即可开始生成');
    });
  }

  function handleSaveDimension(row: RowInput, editingId?: string) {
    if (isDuplicateDimension(dimensionDrafts, row, editingId)) {
      setMessage('该维度描述已存在');
      return false;
    }
    if (editingId) {
      setDimensionDrafts((current) => current.map((draft) => draft.id === editingId ? { ...draft, row } : draft));
      setMessage('维度描述已更新');
    } else {
      setDimensionDrafts((current) => appendDimensionDrafts(current, [row], 'manual').drafts);
      setMessage('已添加到待生成列表');
    }
    return true;
  }

  function handleDeleteDimension(id: string) {
    setDimensionDrafts((current) => current.filter((draft) => draft.id !== id));
    setMessage('已移除该维度');
  }

  async function handleBatchStart() {
    if (!activeRole) return;
    if (!batchStandardDescription.trim()) {
      setMessage('请填写标准主体描述');
      return;
    }
    await withBusy(async () => {
      const created = await createRoleTask(activeRole.id, {
        name: defaultTaskName('批量', descriptionLabel(batchStandardDescription)),
        item_name: '主体',
        standard_description: batchStandardDescription.trim(),
        source_type: 'file',
        rows: [],
      });
      const queued = await generateRoleStandard(activeRole.id, created.id);
      setActiveTask(queued);
      setSelectedItemId(queued.items[0]?.id || '');
      setBatchStandardDescription('');
      await refreshTasks(queued.id, activeRole.id);
      setMessage('正在生成标准形象，完成后请先确认');
    });
  }

  async function handleDimensionStart() {
    if (!activeTask || !activeRole) return;
    if (!activeTask.active_standard_version_id) {
      setMessage('请先确认左侧的标准形象');
      return;
    }
    if (!dimensionDrafts.length) {
      setMessage('请上传文件或手动添加维度描述');
      return;
    }
    await withBusy(async () => {
      const next = await setRoleDimensionsAndRun(activeRole.id, activeTask.id, {
        source_type: dimensionSource(dimensionDrafts),
        rows: dimensionDrafts.map((draft) => draft.row),
      });
      setActiveTask(next);
      setSelectedItemId(next.items[0]?.id || '');
      setDimensionDrafts([]);
      setDimensionIssues([]);
      await refreshTasks(next.id, activeRole.id);
      setMessage('多维度任务已开始生成');
    });
  }

  async function handleSingleRun() {
    if (!activeRole) return;
    const row = normalizeSingleRow(singleRow);
    if (!row) {
      setMessage('请填写图片名称、主体描述和文案');
      return;
    }
    if (!singleItemName.trim() || !singleStandardDescription.trim()) {
      setMessage('请填写主体名称和标准主体描述');
      return;
    }
    await withBusy(async () => {
      const queued = await createRoleSingleRun(activeRole.id, {
        name: defaultTaskName('单个', singleItemName),
        item_name: singleItemName.trim(),
        standard_description: singleStandardDescription.trim(),
        row,
      });
      setActiveTask(queued);
      setSelectedItemId(queued.items[0]?.id || '');
      await refreshTasks(queued.id, activeRole.id);
      setMessage('正在生成标准形象，完成后请先确认');
    });
  }

  async function handleContinueTask() {
    if (!activeTask || !activeRole) return;
    await withBusy(async () => {
      const next = await runRoleTask(activeRole.id, activeTask.id);
      setActiveTask(next);
      await refreshTasks(next.id, activeRole.id);
      setMessage('未完成项已重新入队');
    });
  }

  async function handleRegenerate(item: TaskItemView, row: RowInput) {
    if (!activeTask || !activeRole) return;
    await withBusy(async () => {
      const next = await regenerateRoleItem(activeRole.id, activeTask.id, item.id, row);
      setActiveTask(next);
      setSelectedItemId(item.id);
      setRegenerateItem(null);
      await refreshTasks(activeTask.id, activeRole.id);
      setMessage('已使用更新后的描述重新生成');
    });
  }

  async function handleGenerateStandard() {
    if (!activeTask || !activeRole) return;
    await withBusy(async () => {
      const next = await generateRoleStandard(activeRole.id, activeTask.id);
      setActiveTask(next);
      await refreshTasks(next.id, activeRole.id);
      setMessage('正在生成新的标准形象');
    });
  }

  async function handleConfirmStandard(versionId: string) {
    if (!activeTask || !activeRole) return;
    await withBusy(async () => {
      const next = mode === 'batch'
        ? await confirmRoleStandardOnly(activeRole.id, activeTask.id, versionId)
        : await confirmRoleStandard(activeRole.id, activeTask.id, versionId);
      setActiveTask(next);
      await refreshTasks(next.id, activeRole.id);
      setMessage(mode === 'batch' ? '标准形象已确认，请在右侧上传维度文件' : '标准形象已确认，正在生成图片');
    });
  }

  async function handleRecompose(item: TaskItemView) {
    if (!activeTask || !activeRole) return;
    await withBusy(async () => {
      const next = await recomposeRoleItem(activeRole.id, activeTask.id, item.id);
      setActiveTask(next);
      setSelectedItemId(item.id);
      await refreshTasks(next.id, activeRole.id);
    });
  }

  async function withBusy(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-shell">
      <div className="ambient-grid" aria-hidden="true" />
      {!activeRole ? (
        <RoleGateway
          busy={busy}
          message={roleMessage}
          newRoleName={newRoleName}
          roles={roles}
          onCreate={() => void handleCreateRole()}
          onNameChange={setNewRoleName}
          onRename={(role, name) => void handleRenameRole(role, name)}
          onSelect={(role) => void activateRole(role)}
        />
      ) : (
        <>
          <header className="topbar">
            <div className="brand">
              <div className="brand-mark">剑</div>
              <div>
                <h1>设定集生图工作台</h1>
                <p>{runningCount ? `${activeRole.name} · ${runningCount} 个任务正在生成` : `${activeRole.name} · 运营主体图生成与结果回看`}</p>
              </div>
            </div>
            <ModeSwitch mode={mode} onChange={setMode} />
            <div className="topbar-actions">
              <button className="ghost-button" onClick={clearActiveRole}>
                <Users size={17} weight="bold" />
                切换角色
              </button>
              <button className="ghost-button" onClick={() => void refreshCurrent()} disabled={busy}>
                <ArrowClockwise size={17} weight="bold" />
                刷新
              </button>
              <button className="history-button" onClick={() => setHistoryOpen(true)}>
                <ClockCounterClockwise size={18} weight="bold" />
                历史任务
              </button>
            </div>
          </header>

          <section className="workbench">
            <AnimatePresence mode="wait">
              {mode === 'batch' ? (
                <motion.section
                  key="batch"
                  className="composer-panel"
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={spring}
                >
                    <BatchComposer
                      activeTask={displayedTask}
                      capabilities={capabilities}
                      standardDescription={batchStandardDescription}
                      busy={busy}
                      message={message}
                      onStart={handleBatchStart}
                      onConfirmStandard={(versionId) => void handleConfirmStandard(versionId)}
                      onGenerateStandard={() => void handleGenerateStandard()}
                      onStandardDescriptionChange={setBatchStandardDescription}
                    />
                </motion.section>
              ) : (
                <motion.section
                  key="single"
                  className="composer-panel"
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={spring}
                >
                  <SingleComposer
                    busy={busy}
                    capabilities={capabilities}
                    message={message}
                    row={singleRow}
                    itemName={singleItemName}
                    standardDescription={singleStandardDescription}
                    onRun={handleSingleRun}
                    onRowChange={setSingleRow}
                    onItemNameChange={setSingleItemName}
                    onStandardDescriptionChange={setSingleStandardDescription}
                  />
                </motion.section>
              )}
            </AnimatePresence>

            <ResultWorkspace
              activeTask={displayedTask}
              busy={busy}
              mode={mode}
              selectedItem={selectedItem}
              capabilities={capabilities}
              drafts={dimensionDrafts}
              headers={dimensionHeaders}
              issues={dimensionIssues}
              message={message}
              onDeleteDraft={handleDeleteDimension}
              onSaveDraft={handleSaveDimension}
              onFile={handlePreviewFile}
              onRequireStandard={() => setMessage('请先生成并确认主体形象')}
              onStartDimensions={() => void handleDimensionStart()}
              onContinue={() => void handleContinueTask()}
              onConfirmStandard={(versionId) => void handleConfirmStandard(versionId)}
              onGenerateStandard={() => void handleGenerateStandard()}
              onRecompose={(item) => void handleRecompose(item)}
              onRegenerate={setRegenerateItem}
              onSelectItem={setSelectedItemId}
            />
          </section>

          <HistoryDrawer
            activeTaskId={activeTask?.id || ''}
            open={historyOpen}
            tasks={tasks}
            onClose={() => setHistoryOpen(false)}
            onSelect={(task) => {
              setHistoryOpen(false);
              void loadTask(task.id);
            }}
          />
          <RegenerateDialog
            busy={busy}
            item={regenerateItem}
            onClose={() => setRegenerateItem(null)}
            onSubmit={(item, row) => void handleRegenerate(item, row)}
          />
        </>
      )}
    </main>
  );
}

function RoleGateway({
  busy,
  message,
  newRoleName,
  onCreate,
  onNameChange,
  onRename,
  onSelect,
  roles,
}: {
  busy: boolean;
  message: string;
  newRoleName: string;
  roles: RoleSummary[];
  onCreate: () => void;
  onNameChange: (value: string) => void;
  onRename: (role: RoleSummary, name: string) => void;
  onSelect: (role: RoleSummary) => void;
}) {
  const [renamingId, setRenamingId] = useState('');
  const [renameValue, setRenameValue] = useState('');

  function startRename(role: RoleSummary) {
    setRenamingId(role.id);
    setRenameValue(role.name);
  }

  function submitRename(role: RoleSummary) {
    const name = renameValue.trim();
    if (!name || name === role.name) {
      setRenamingId('');
      return;
    }
    onRename(role, name);
    setRenamingId('');
  }

  return (
    <motion.section className="role-gateway" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
      <div className="role-board">
        <div className="role-board-head">
          <div>
            <span className="section-kicker">角色选择</span>
            <h2>选择角色</h2>
            <p>进入后只展示该角色的任务和生成结果</p>
          </div>
        </div>
        <InlineMessage message={message} />
        <div className="role-list">
          {roles.map((role) => {
            const renaming = renamingId === role.id;
            return (
              <motion.article key={role.id} className="role-card" layout>
                <button className="role-main" onClick={() => onSelect(role)}>
                  <span className="role-avatar">{role.name.slice(0, 1).toUpperCase()}</span>
                  <div>
                    <span className="role-title-line">
                      <strong>{role.name}</strong>
                      {role.id === 'admin' && <em>默认</em>}
                    </span>
                    <span>{role.running_count ? `正在生成 ${role.running_count} 个 · 共 ${role.task_count} 个任务` : `共 ${role.task_count} 个任务`}</span>
                  </div>
                  <ArrowRight size={18} weight="bold" />
                </button>
                {role.id !== 'admin' && (
                  <div className="role-rename">
                    {renaming ? (
                      <>
                        <input
                          value={renameValue}
                          autoFocus
                          onChange={(event) => setRenameValue(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') submitRename(role);
                            if (event.key === 'Escape') setRenamingId('');
                          }}
                        />
                        <button className="icon-action" aria-label={`保存 ${role.name} 名称`} disabled={busy} onClick={() => submitRename(role)}>
                          <Check size={16} weight="bold" />
                        </button>
                      </>
                    ) : (
                      <button className="icon-action" aria-label={`重命名 ${role.name}`} onClick={() => startRename(role)}>
                        <PencilSimple size={16} weight="bold" />
                      </button>
                    )}
                  </div>
                )}
              </motion.article>
            );
          })}
          {!roles.length && <div className="empty-line">暂无角色</div>}
        </div>
        <div className="role-create">
          <label htmlFor="role-name">没有合适的角色？</label>
          <div>
            <input id="role-name" value={newRoleName} placeholder="新建角色名称" onChange={(event) => onNameChange(event.target.value)} />
            <button className="soft-button compact" disabled={busy} onClick={onCreate}>
              <UserPlus size={16} weight="bold" />
              新建并进入
            </button>
          </div>
        </div>
      </div>
    </motion.section>
  );
}

function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div className="mode-switch" role="tablist" aria-label="生图入口">
      {[
        { key: 'batch' as const, label: '批量生图', icon: Table },
        { key: 'single' as const, label: '单个生图', icon: MagicWand },
      ].map((item) => {
        const Icon = item.icon;
        return (
          <button key={item.key} className={mode === item.key ? 'active' : ''} onClick={() => onChange(item.key)} role="tab" aria-selected={mode === item.key}>
            {mode === item.key && <motion.span className="mode-pill" layoutId="mode-pill" transition={spring} />}
            <Icon size={17} weight="bold" />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function BatchComposer(props: {
  activeTask: TaskDetail | null;
  busy: boolean;
  capabilities: SystemCapabilities | null;
  message: string;
  standardDescription: string;
  onStart: () => void;
  onConfirmStandard: (versionId: string) => void;
  onGenerateStandard: () => void;
  onStandardDescriptionChange: (value: string) => void;
}) {
  return (
    <>
      <PanelIntro
        eyebrow="标准形象"
        title="生成标准主体"
        description="输入稳定、完整的主体描述，生成后确认标准形象"
        icon={<Images size={24} weight="duotone" />}
      />
      <div className="field-stack">
        <textarea
          id="batch-standard-description"
          aria-label="标准主体描述"
          value={props.standardDescription}
          placeholder="描述固定轮廓、数量、材质、主色、纹样位置和关键部件"
          onChange={(event) => props.onStandardDescriptionChange(event.target.value)}
        />
      </div>

      {props.capabilities && !props.capabilities.three_stage_ready && <ConfigurationNotice missing={props.capabilities.missing} />}
      <button className="primary-button" onClick={props.onStart} disabled={props.busy || !props.standardDescription.trim() || props.capabilities?.three_stage_ready === false}>
        <MagicWand size={18} weight="bold" />
        生成标准形象
      </button>
      {props.activeTask?.workflow_version === 'v2' && (
        <StandardReview
          busy={props.busy}
          task={props.activeTask}
          onConfirm={props.onConfirmStandard}
          onGenerate={props.onGenerateStandard}
        />
      )}
    </>
  );
}

function SingleComposer(props: {
  busy: boolean;
  capabilities: SystemCapabilities | null;
  itemName: string;
  message: string;
  row: RowInput;
  standardDescription: string;
  onItemNameChange: (value: string) => void;
  onRun: () => void;
  onRowChange: (row: RowInput) => void;
  onStandardDescriptionChange: (value: string) => void;
}) {
  function update(key: keyof RowInput, value: string) {
    props.onRowChange({ ...props.row, [key]: value });
  }

  return (
    <>
      <PanelIntro
        eyebrow="单个入口"
        title="从标准形象生成一个维度"
        description="单个任务同样需要先确认主体标准形象"
        icon={<ImageSquare size={24} weight="duotone" />}
      />
      <div className="field-stack">
        <label htmlFor="single-item-name">主体名称</label>
        <input id="single-item-name" value={props.itemName} onChange={(event) => props.onItemNameChange(event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="single-standard-description">标准主体描述</label>
        <textarea id="single-standard-description" value={props.standardDescription} onChange={(event) => props.onStandardDescriptionChange(event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="single-image-name">图片名称</label>
        <input id="single-image-name" value={props.row.image_name} onChange={(event) => update('image_name', event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="single-description">本维度描述</label>
        <textarea id="single-description" value={props.row.item_description} onChange={(event) => update('item_description', event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="single-visual">画面要求</label>
        <textarea id="single-visual" value={props.row.visual_requirements} onChange={(event) => update('visual_requirements', event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="single-copywriting">文案</label>
        <textarea id="single-copywriting" value={props.row.copywriting} onChange={(event) => update('copywriting', event.target.value)} />
      </div>
      <InlineMessage message={props.message} />
      {props.capabilities && !props.capabilities.three_stage_ready && <ConfigurationNotice missing={props.capabilities.missing} />}
      <button className="primary-button" onClick={props.onRun} disabled={props.busy || props.capabilities?.three_stage_ready === false}>
        <MagicWand size={18} weight="bold" />
        生成标准形象
      </button>
    </>
  );
}

function ConfigurationNotice({ missing }: { missing: string[] }) {
  return (
    <div className="configuration-notice">
      <WarningCircle size={18} weight="bold" />
      <div>
        <strong>三阶段生图服务待配置</strong>
        <span>请联系管理员完成标准图、维度图和素材服务配置</span>
        <small>{missing.join(' · ')}</small>
      </div>
    </div>
  );
}

function PanelIntro({ description, eyebrow, icon, title }: { description: string; eyebrow: string; icon: ReactNode; title: string }) {
  return (
    <div className="panel-intro">
      <div className="intro-icon">{icon}</div>
      <div>
        <span>{eyebrow}</span>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
    </div>
  );
}

function ResultWorkspace(props: {
  activeTask: TaskDetail | null;
  busy: boolean;
  capabilities: SystemCapabilities | null;
  drafts: DimensionDraft[];
  headers: Record<keyof RowInput, string>;
  issues: string[];
  message: string;
  mode: Mode;
  selectedItem: TaskItemView | null;
  onConfirmStandard: (versionId: string) => void;
  onContinue: () => void;
  onDeleteDraft: (id: string) => void;
  onGenerateStandard: () => void;
  onFile: (file?: File | null) => void;
  onRecompose: (item: TaskItemView) => void;
  onRequireStandard: () => void;
  onSaveDraft: (row: RowInput, editingId?: string) => boolean;
  onRegenerate: (item: TaskItemView) => void;
  onSelectItem: (itemId: string) => void;
  onStartDimensions: () => void;
}) {
  const task = props.activeTask;
  const canContinue = Boolean(task && task.workflow_version === 'v2' && task.active_standard_version_id && task.phase === 'complete' && task.success_count < task.total_count);

  return (
    <section className="result-workspace">
      {props.mode === 'single' && <div className="result-header">
        <div>
          <span className="section-kicker">单个结果</span>
          <h2>{task?.name || '等待生成结果'}</h2>
        </div>
        {task ? (
          <div className="result-actions">
            <StatusBadge status={taskDisplayStatus(task)} />
            {canContinue && (
              <button className="soft-button compact" onClick={props.onContinue} disabled={props.busy}>
                <Play size={16} weight="bold" />
                继续生成
              </button>
            )}
          </div>
        ) : null}
      </div>}

      {!task ? (
        props.mode === 'batch' ? (
          <DimensionImporter
            active={false}
            busy={props.busy}
            capabilities={props.capabilities}
            drafts={props.drafts}
            headers={props.headers}
            issues={props.issues}
            message={props.message}
            onDeleteDraft={props.onDeleteDraft}
            onFile={props.onFile}
            onRequireStandard={props.onRequireStandard}
            onSaveDraft={props.onSaveDraft}
            onStart={props.onStartDimensions}
          />
        ) : <EmptyResult />
      ) : (
        <>
          {props.mode === 'single' && task.total_count > 0 && <TaskMeter task={task} />}
          {task.workflow_version !== 'legacy' && props.mode === 'single' ? (
            <StandardReview
              busy={props.busy}
              task={task}
              onConfirm={props.onConfirmStandard}
              onGenerate={props.onGenerateStandard}
            />
          ) : null}
          {props.mode === 'batch' && (
            <DimensionImporter
              active={task.workflow_version === 'v2' && Boolean(task.active_standard_version_id)}
              busy={props.busy}
              capabilities={props.capabilities}
              drafts={props.drafts}
              headers={props.headers}
              issues={props.issues}
              message={props.message}
              onDeleteDraft={props.onDeleteDraft}
              onFile={props.onFile}
              onRequireStandard={props.onRequireStandard}
              onSaveDraft={props.onSaveDraft}
              onStart={props.onStartDimensions}
            />
          )}
          {task.items.length > 0 && (task.workflow_version === 'legacy' || task.active_standard_version_id) && (
            <div className="result-layout">
              <DetailPanel item={props.selectedItem} />
              <ResultGallery
                activeItemId={props.selectedItem?.id || ''}
                items={task.items}
                legacy={task.workflow_version === 'legacy'}
                onRecompose={props.onRecompose}
                onRegenerate={props.onRegenerate}
                onSelectItem={props.onSelectItem}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}

function StandardReview({ busy, onConfirm, onGenerate, task }: { busy: boolean; onConfirm: (versionId: string) => void; onGenerate: () => void; task: TaskDetail }) {
  const latest = task.standard_versions[0];
  const generating = task.phase === 'standard_generating';
  const active = task.standard_versions.find((version) => version.id === task.active_standard_version_id);
  return (
    <section className="standard-review">
      <div className="standard-review-head">
        <div>
          <span className="section-kicker">标准形象</span>
          <div className="standard-meta">
            <StatusBadge status={generating ? 'standard_generating' : latest?.status || task.phase} />
            {latest && <span>版本 {latest.version_no}</span>}
            {active && <span>当前采用版本 {active.version_no}</span>}
          </div>
        </div>
      </div>
      {latest?.error && <p className="error-text">{latest.error}</p>}
      <div className="standard-stage">
        {latest?.image_url ? <img src={latest.image_url} alt={`${task.item_name} 标准形象`} /> : <ImagePlaceholder status={generating ? 'running' : 'pending'} large />}
      </div>
      <div className="standard-actions">
        <button className="soft-button compact" onClick={onGenerate} disabled={busy || generating}>
          <ArrowClockwise size={16} weight="bold" />
          {latest ? '重新生成标准图' : '生成标准图'}
        </button>
        {latest?.status === 'ready' && (
          <button className="primary-button compact" onClick={() => onConfirm(latest.id)} disabled={busy}>
            <Check size={16} weight="bold" />
            确认标准形象
          </button>
        )}
      </div>
      <div className="standard-description">
        {task.item_name !== '主体' && <h3>{task.item_name}</h3>}
        <div className="standard-description-scroll" tabIndex={0} aria-label="标准主体描述">
          <p>{task.standard_description}</p>
        </div>
      </div>
    </section>
  );
}

function DimensionImporter({ active, busy, capabilities, drafts, headers, issues, message, onDeleteDraft, onFile, onRequireStandard, onSaveDraft, onStart }: {
  active: boolean;
  busy: boolean;
  capabilities: SystemCapabilities | null;
  drafts: DimensionDraft[];
  headers: Record<keyof RowInput, string>;
  issues: string[];
  message: string;
  onDeleteDraft: (id: string) => void;
  onFile: (file?: File | null) => void;
  onRequireStandard: () => void;
  onSaveDraft: (row: RowInput, editingId?: string) => boolean;
  onStart: () => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState<RowInput>(EMPTY_ROW);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!active) closeForm();
  }, [active]);

  function closeForm() {
    setFormOpen(false);
    setEditingId('');
    setForm(EMPTY_ROW);
    setFormError('');
  }

  function openManual() {
    if (!active) {
      onRequireStandard();
      return;
    }
    setEditingId('');
    setForm(EMPTY_ROW);
    setFormError('');
    setFormOpen(true);
  }

  function editDraft(draft: DimensionDraft) {
    setEditingId(draft.id);
    setForm(draft.row);
    setFormError('');
    setFormOpen(true);
  }

  function submitForm() {
    const row = normalizeManualDimension(form);
    if (!row) {
      setFormError('请填写图片名称、主体描述和文案');
      return;
    }
    if (onSaveDraft(row, editingId || undefined)) closeForm();
  }

  function updateForm(key: keyof RowInput, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setFormError('');
  }

  return (
    <section className="dimension-importer">
      <PanelIntro
        eyebrow="多维度生成"
        title="上传多维度主体"
        description={active ? '标准形象已确认，可以导入各维度描述并开始生成' : '确认左侧标准形象后，再导入维度描述'}
        icon={<Table size={24} weight="duotone" />}
      />
      <div className="import-strip">
        {active ? (
          <label className="upload-button">
            <FileArrowUp size={18} weight="bold" />
            上传 Excel/CSV 维度文件
            <input type="file" accept=".xlsx,.xls,.csv" onChange={(event) => onFile(event.target.files?.[0])} />
          </label>
        ) : (
          <button type="button" className="upload-button locked" onClick={onRequireStandard}>
            <FileArrowUp size={18} weight="bold" />
            上传 Excel/CSV 维度文件
          </button>
        )}
        <button type="button" className={`soft-button ${active ? '' : 'locked'}`} onClick={openManual}>
          <Plus size={18} weight="bold" />
          手动添加
        </button>
      </div>
      <AnimatePresence initial={false}>
        {formOpen && (
          <motion.div className="manual-dimension-form" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <div className="manual-form-scroll">
              <div className="manual-form-grid">
                <div className="field-stack">
                  <label htmlFor="manual-image-name">图片名称</label>
                  <input id="manual-image-name" value={form.image_name} onChange={(event) => updateForm('image_name', event.target.value)} />
                </div>
                <div className="field-stack">
                  <label htmlFor="manual-item-description">主体描述</label>
                  <textarea id="manual-item-description" value={form.item_description} onChange={(event) => updateForm('item_description', event.target.value)} />
                </div>
                <div className="field-stack">
                  <label htmlFor="manual-visual-requirements">画面要求</label>
                  <textarea id="manual-visual-requirements" value={form.visual_requirements} onChange={(event) => updateForm('visual_requirements', event.target.value)} />
                </div>
                <div className="field-stack">
                  <label htmlFor="manual-copywriting">文案</label>
                  <textarea id="manual-copywriting" value={form.copywriting} onChange={(event) => updateForm('copywriting', event.target.value)} />
                </div>
              </div>
            </div>
            {formError && <p className="error-text manual-form-error">{formError}</p>}
            <div className="manual-form-actions">
              <button type="button" className="soft-button compact" onClick={closeForm}>取消</button>
              <button type="button" className="primary-button compact" onClick={submitForm}>{editingId ? '保存修改' : '添加到列表'}</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <DimensionDraftList drafts={drafts} headers={headers} issues={issues} onDelete={onDeleteDraft} onEdit={editDraft} />
      <InlineMessage message={message} />
      <button className="primary-button" onClick={onStart} disabled={busy || !active || !drafts.length || capabilities?.three_stage_ready === false}>
        <Play size={18} weight="bold" />
        开始多维度生图
      </button>
    </section>
  );
}

function DimensionDraftList({ drafts, headers, issues, onDelete, onEdit }: {
  drafts: DimensionDraft[];
  headers: Record<keyof RowInput, string>;
  issues: string[];
  onDelete: (id: string) => void;
  onEdit: (draft: DimensionDraft) => void;
}) {
  if (!drafts.length && !issues.length) return null;
  return (
    <div className="dimension-draft-block">
      {drafts.length > 0 && <div className="preview-summary"><Table size={18} weight="bold" /><strong>待生成 {drafts.length} 个维度</strong></div>}
      {issues.map((issue) => <p className="preview-note" key={issue}>{issue}</p>)}
      <div className="dimension-draft-list">
        {drafts.length > 0 && (
          <div className="dimension-draft-row dimension-draft-header">
            <span>序号</span>
            <strong>{headers.image_name}</strong>
            <strong>{headers.item_description}</strong>
            <strong>{headers.visual_requirements}</strong>
            <strong>{headers.copywriting}</strong>
            <strong>来源</strong>
            <strong>操作</strong>
          </div>
        )}
        {drafts.map((draft, index) => (
          <div className="dimension-draft-row" key={draft.id}>
            <span>{index + 1}</span>
            <strong title={draft.row.image_name}>{draft.row.image_name}</strong>
            <p title={draft.row.item_description}>{draft.row.item_description}</p>
            <p title={draft.row.visual_requirements}>{draft.row.visual_requirements || '-'}</p>
            <p title={draft.row.copywriting}>{draft.row.copywriting}</p>
            <small>{draft.source === 'file' ? '文件导入' : '手动添加'}</small>
            <div className="dimension-draft-actions">
              <button className="icon-action" type="button" aria-label={`编辑 ${draft.row.image_name}`} onClick={() => onEdit(draft)}><PencilSimple size={16} weight="bold" /></button>
              <button className="icon-action danger" type="button" aria-label={`删除 ${draft.row.image_name}`} onClick={() => onDelete(draft.id)}><Trash size={16} weight="bold" /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TaskMeter({ task }: { task: TaskDetail }) {
  const done = task.total_count ? Math.round((task.success_count / task.total_count) * 100) : 0;
  return (
    <div className="task-meter">
      <div>
        <strong>{task.success_count}</strong>
        <span>成功</span>
      </div>
      <div>
        <strong>{task.failed_count}</strong>
        <span>失败</span>
      </div>
      <div>
        <strong>{task.total_count}</strong>
        <span>总数</span>
      </div>
      <div className="meter-line" aria-label={`完成进度 ${done}%`}>
        <motion.span animate={{ width: `${done}%` }} transition={spring} />
      </div>
    </div>
  );
}

function ResultGallery({
  activeItemId,
  items,
  legacy,
  onRecompose,
  onRegenerate,
  onSelectItem,
}: {
  activeItemId: string;
  items: TaskItemView[];
  legacy: boolean;
  onRecompose: (item: TaskItemView) => void;
  onRegenerate: (item: TaskItemView) => void;
  onSelectItem: (itemId: string) => void;
}) {
  return (
    <motion.div className="gallery-panel" layout>
      <div className="gallery-head">
        <h3>子任务状态</h3>
        <span>{items.length} 项</span>
      </div>
      <motion.div className="result-gallery" initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05 } } }}>
        {items.map((item) => (
          <motion.article
            key={item.id}
            className={`result-card ${activeItemId === item.id ? 'selected' : ''}`}
            layout
            variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }}
            transition={spring}
            tabIndex={0}
            onClick={() => onSelectItem(item.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onSelectItem(item.id);
            }}
          >
            <div className="thumb-frame">
              {item.current_attempt_id ? <img src={`/api/images/${item.current_attempt_id}`} alt={`${item.image_name} 生成图`} /> : <ImagePlaceholder status={item.status} />}
            </div>
            <div className="result-card-body">
              <div>
                <strong>{item.row_index}. {item.image_name}</strong>
                <StatusBadge status={item.status} />
              </div>
              {item.error ? <p className="error-text">{item.error}</p> : <p>{item.copywriting}</p>}
            </div>
            {!legacy && (
              <button
                className="icon-action"
                aria-label={item.illustration_url && !item.image_url ? `重新合成 ${item.image_name}` : `重新生成 ${item.image_name}`}
                disabled={item.status === 'running'}
                onClick={(event) => {
                  event.stopPropagation();
                  if (item.illustration_url && !item.image_url) onRecompose(item);
                  else onRegenerate(item);
                }}
              >
                <ArrowClockwise size={16} weight="bold" />
              </button>
            )}
          </motion.article>
        ))}
      </motion.div>
    </motion.div>
  );
}

function DetailPanel({ item }: { item: TaskItemView | null }) {
  const [variant, setVariant] = useState<'final' | 'illustration'>('final');
  useEffect(() => setVariant('final'), [item?.id]);
  const currentImage = variant === 'illustration' ? item?.illustration_url : item?.image_url;
  return (
    <motion.aside className="detail-panel" layout>
      {!item ? (
        <div className="detail-empty">
          <ImageSquare size={42} weight="duotone" />
          <p>生成后在这里查看大图</p>
        </div>
      ) : (
        <>
          {item.illustration_url && (
            <div className="image-variant-switch" role="tablist" aria-label="图片版本">
              <button className={variant === 'final' ? 'active' : ''} onClick={() => setVariant('final')}>最终图鉴</button>
              <button className={variant === 'illustration' ? 'active' : ''} onClick={() => setVariant('illustration')}>原始维度图</button>
            </div>
          )}
          <div className="image-stage">
            {currentImage ? <img src={currentImage} alt={`${item.image_name} 生成结果`} /> : <ImagePlaceholder status={item.status} large />}
          </div>
        </>
      )}
    </motion.aside>
  );
}

function RegenerateDialog({ busy, item, onClose, onSubmit }: {
  busy: boolean;
  item: TaskItemView | null;
  onClose: () => void;
  onSubmit: (item: TaskItemView, row: RowInput) => void;
}) {
  const [form, setForm] = useState<RowInput>(EMPTY_ROW);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!item) return;
    setForm({
      image_name: item.image_name,
      item_description: item.item_description,
      visual_requirements: item.visual_requirements,
      copywriting: item.copywriting,
    });
    setError('');
  }, [item]);

  function update(key: keyof RowInput, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setError('');
  }

  function submit() {
    if (!item) return;
    const row = normalizeManualDimension(form);
    if (!row) {
      setError('请填写图片名称、主体描述和文案');
      return;
    }
    onSubmit(item, row);
  }

  return (
    <AnimatePresence>
      {item && (
        <>
          <motion.div className="drawer-scrim regenerate-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={busy ? undefined : onClose} />
          <motion.section className="regenerate-dialog" role="dialog" aria-modal="true" aria-labelledby="regenerate-title" initial={{ opacity: 0, y: 18, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.98 }} transition={spring}>
            <div className="regenerate-head">
              <div>
                <span className="section-kicker">重新生成</span>
                <h2 id="regenerate-title">编辑子任务描述</h2>
              </div>
              <button type="button" className="icon-action" aria-label="关闭编辑" onClick={onClose} disabled={busy}><X size={18} weight="bold" /></button>
            </div>
            <div className="regenerate-form">
              <div className="field-stack">
                <label htmlFor="regenerate-image-name">图片名称</label>
                <input id="regenerate-image-name" value={form.image_name} onChange={(event) => update('image_name', event.target.value)} />
              </div>
              <div className="field-stack">
                <label htmlFor="regenerate-item-description">主体描述</label>
                <textarea id="regenerate-item-description" value={form.item_description} onChange={(event) => update('item_description', event.target.value)} />
              </div>
              <div className="field-stack">
                <label htmlFor="regenerate-visual-requirements">画面要求</label>
                <textarea id="regenerate-visual-requirements" value={form.visual_requirements} onChange={(event) => update('visual_requirements', event.target.value)} />
              </div>
              <div className="field-stack">
                <label htmlFor="regenerate-copywriting">文案</label>
                <textarea id="regenerate-copywriting" value={form.copywriting} onChange={(event) => update('copywriting', event.target.value)} />
              </div>
            </div>
            {error && <p className="error-text">{error}</p>}
            <div className="regenerate-actions">
              <button type="button" className="soft-button" onClick={onClose} disabled={busy}>取消</button>
              <button type="button" className="primary-button" onClick={submit} disabled={busy}><ArrowClockwise size={17} weight="bold" />保存并重新生成</button>
            </div>
          </motion.section>
        </>
      )}
    </AnimatePresence>
  );
}

function HistoryDrawer({
  activeTaskId,
  onClose,
  onSelect,
  open,
  tasks,
}: {
  activeTaskId: string;
  onClose: () => void;
  onSelect: (task: TaskSummary) => void;
  open: boolean;
  tasks: TaskSummary[];
}) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="drawer-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.aside className="history-drawer" initial={{ x: 420 }} animate={{ x: 0 }} exit={{ x: 420 }} transition={spring}>
            <div className="drawer-head">
              <div>
                <span className="section-kicker">历史任务</span>
                <h2>生成结果回看</h2>
              </div>
              <button className="icon-action" onClick={onClose} aria-label="关闭历史任务">
                <X size={18} weight="bold" />
              </button>
            </div>
            <div className="history-list">
              {tasks.map((task) => (
                <button key={task.id} className={`history-item ${activeTaskId === task.id ? 'selected' : ''}`} onClick={() => onSelect(task)}>
                  <div>
                    <strong>{task.name}</strong>
                    <span>{formatTime(task.updated_at)}</span>
                  </div>
                  <div>
                    <StatusBadge status={taskDisplayStatus(task)} />
                    <span>{task.success_count}/{task.total_count}</span>
                  </div>
                </button>
              ))}
              {!tasks.length && <div className="empty-line">暂无历史任务</div>}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function InlineMessage({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="inline-message">
      <WarningCircle size={18} weight="bold" />
      <span>{message}</span>
    </div>
  );
}

function EmptyResult() {
  return (
    <div className="empty-result">
      <motion.div animate={{ y: [0, -6, 0] }} transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}>
        <ImageSquare size={54} weight="duotone" />
      </motion.div>
      <h3>还没有生成结果</h3>
      <p>从左侧入口开始后，图片和子任务状态会在这里更新</p>
    </div>
  );
}

function ImagePlaceholder({ large, status }: { large?: boolean; status: string }) {
  return (
    <div className={`image-placeholder ${large ? 'large' : ''}`}>
      {status === 'running' ? <span className="breathing-dot" /> : <ImageSquare size={large ? 42 : 28} weight="duotone" />}
      <span>{status === 'running' ? '生成中' : '等待图片'}</span>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${status}`}>{statusLabel(status)}</span>;
}

function normalizeSingleRow(row: RowInput): RowInput | null {
  const next = {
    image_name: row.image_name.trim(),
    item_description: row.item_description.trim(),
    visual_requirements: row.visual_requirements.trim(),
    copywriting: row.copywriting.trim(),
  };
  return next.image_name && next.item_description && next.copywriting ? next : null;
}

function normalizeManualDimension(row: RowInput): RowInput | null {
  return normalizeSingleRow(row);
}

function defaultTaskName(kind: '批量' | '单个', subjectName: string) {
  const timestamp = new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return `${subjectName.trim()} · ${kind}生图 ${timestamp}`;
}

function descriptionLabel(description: string) {
  return description.trim().split(/[，。；：,.;:]/, 1)[0].slice(0, 18) || '标准主体';
}

function setRoleUrl(roleId: string) {
  const url = new URL(window.location.href);
  url.searchParams.set('role', roleId);
  window.history.replaceState(null, '', url.toString());
}

function clearRoleUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete('role');
  window.history.replaceState(null, '', url.pathname + url.search);
}

function formatTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function statusLabel(status: string) {
  const text: Record<string, string> = {
    draft: '草稿',
    pending: '等待',
    running: '运行中',
    succeeded: '成功',
    partial_failed: '部分失败',
    failed: '失败',
    ready: '待确认',
    confirmed: '已确认',
    standard_pending: '等待标准图',
    standard_generating: '标准图生成中',
    standard_review: '待确认标准图',
    dimension_generating: '维度生成中',
    complete: '已完成',
    legacy: '历史流程',
  };
  return text[status] || status;
}

function taskDisplayStatus(task: TaskSummary) {
  return task.workflow_version === 'legacy' || task.phase === 'complete' ? task.status : task.phase;
}

function matchesMode(sourceType: SourceType, mode: Mode) {
  return mode === 'single' ? sourceType === 'single' : sourceType !== 'single';
}
