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
  Table,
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
  type ImportPreview,
  type RoleSummary,
  type RowInput,
  type SourceType,
  type SystemCapabilities,
  type TaskDetail,
  type TaskItemView,
  type TaskStatus,
  type TaskSummary,
} from './api';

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
  const [batchTaskName, setBatchTaskName] = useState(defaultTaskName('批量'));
  const [batchItemName, setBatchItemName] = useState('');
  const [batchStandardDescription, setBatchStandardDescription] = useState('');
  const [singleTaskName, setSingleTaskName] = useState(defaultTaskName('单个'));
  const [singleItemName, setSingleItemName] = useState('老龙袍');
  const [singleStandardDescription, setSingleStandardDescription] = useState('黑金色中式修仙法袍，宽袍大袖，交领层叠，玄墨丝绸质感，暗金滚边，袍面绣有九条云海金龙。');
  const [importSource, setImportSource] = useState<SourceType>('file');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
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
      setImportSource('file');
      setPreview(await previewFile(file));
      setMessage('文件已解析，确认行数后即可开始生成');
    });
  }

  async function handleBatchStart() {
    if (!activeRole) return;
    if (!preview?.rows.length) {
      setMessage('请先上传 Excel/CSV 文件');
      return;
    }
    if (!batchItemName.trim() || !batchStandardDescription.trim()) {
      setMessage('请填写物品名称和标准物品描述');
      return;
    }
    await withBusy(async () => {
      const created = await createRoleTask(activeRole.id, {
        name: batchTaskName,
        item_name: batchItemName.trim(),
        standard_description: batchStandardDescription.trim(),
        source_type: importSource,
        rows: preview.rows,
      });
      const queued = await generateRoleStandard(activeRole.id, created.id);
      setActiveTask(queued);
      setSelectedItemId(queued.items[0]?.id || '');
      setPreview(null);
      setBatchTaskName(defaultTaskName('批量'));
      setBatchItemName('');
      setBatchStandardDescription('');
      await refreshTasks(queued.id, activeRole.id);
      setMessage('正在生成标准形象，完成后请先确认');
    });
  }

  async function handleSingleRun() {
    if (!activeRole) return;
    const row = normalizeSingleRow(singleRow);
    if (!row) {
      setMessage('请填写图片名称、物品描述和文案');
      return;
    }
    if (!singleItemName.trim() || !singleStandardDescription.trim()) {
      setMessage('请填写物品名称和标准物品描述');
      return;
    }
    await withBusy(async () => {
      const queued = await createRoleSingleRun(activeRole.id, {
        name: singleTaskName,
        item_name: singleItemName.trim(),
        standard_description: singleStandardDescription.trim(),
        row,
      });
      setActiveTask(queued);
      setSelectedItemId(queued.items[0]?.id || '');
      setSingleTaskName(defaultTaskName('单个'));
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

  async function handleRegenerate(item: TaskItemView) {
    if (!activeTask || !activeRole) return;
    await withBusy(async () => {
      const next = await regenerateRoleItem(activeRole.id, activeTask.id, item.id);
      setActiveTask(next);
      setSelectedItemId(item.id);
      await refreshTasks(activeTask.id, activeRole.id);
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
      const next = await confirmRoleStandard(activeRole.id, activeTask.id, versionId);
      setActiveTask(next);
      await refreshTasks(next.id, activeRole.id);
      setMessage('标准形象已确认，全部维度开始生成');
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
                <p>{runningCount ? `${activeRole.name} · ${runningCount} 个任务正在生成` : `${activeRole.name} · 运营物品图生成与结果回看`}</p>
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
                      capabilities={capabilities}
                      itemName={batchItemName}
                      standardDescription={batchStandardDescription}
                      busy={busy}
                      message={message}
                      preview={preview}
                      taskName={batchTaskName}
                      onFile={handlePreviewFile}
                      onStart={handleBatchStart}
                      onItemNameChange={setBatchItemName}
                      onStandardDescriptionChange={setBatchStandardDescription}
                      onTaskNameChange={setBatchTaskName}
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
                    taskName={singleTaskName}
                    itemName={singleItemName}
                    standardDescription={singleStandardDescription}
                    onRun={handleSingleRun}
                    onRowChange={setSingleRow}
                    onTaskNameChange={setSingleTaskName}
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
              onContinue={() => void handleContinueTask()}
              onConfirmStandard={(versionId) => void handleConfirmStandard(versionId)}
              onGenerateStandard={() => void handleGenerateStandard()}
              onRecompose={(item) => void handleRecompose(item)}
              onRegenerate={(item) => void handleRegenerate(item)}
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
  busy: boolean;
  capabilities: SystemCapabilities | null;
  itemName: string;
  message: string;
  preview: ImportPreview | null;
  standardDescription: string;
  taskName: string;
  onFile: (file?: File | null) => void;
  onItemNameChange: (value: string) => void;
  onStart: () => void;
  onStandardDescriptionChange: (value: string) => void;
  onTaskNameChange: (value: string) => void;
}) {
  return (
    <>
      <PanelIntro
        eyebrow="批量入口"
        title="先确定一个物品，再展开多个维度"
        description="标准形象确认后，表格中的维度才会批量生成"
        icon={<Images size={24} weight="duotone" />}
      />
      <div className="field-stack">
        <label htmlFor="batch-task-name">任务名称</label>
        <input id="batch-task-name" value={props.taskName} onChange={(event) => props.onTaskNameChange(event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="batch-item-name">物品名称</label>
        <input id="batch-item-name" value={props.itemName} placeholder="例如：山水印" onChange={(event) => props.onItemNameChange(event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="batch-standard-description">标准物品描述</label>
        <textarea
          id="batch-standard-description"
          value={props.standardDescription}
          placeholder="描述固定轮廓、数量、材质、主色、纹样位置和关键部件"
          onChange={(event) => props.onStandardDescriptionChange(event.target.value)}
        />
      </div>

      <div className="import-strip">
        <label className="upload-button">
          <FileArrowUp size={18} weight="bold" />
          上传 Excel/CSV 自动解析
          <input type="file" accept=".xlsx,.xls,.csv" onChange={(event) => props.onFile(event.target.files?.[0])} />
        </label>
      </div>

      <PreviewSummary preview={props.preview} />
      {props.capabilities && !props.capabilities.three_stage_ready && <ConfigurationNotice missing={props.capabilities.missing} />}
      <InlineMessage message={props.message} />

      <button className="primary-button" onClick={props.onStart} disabled={props.busy || !props.preview?.rows.length || props.capabilities?.three_stage_ready === false}>
        <MagicWand size={18} weight="bold" />
        生成标准形象
      </button>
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
  taskName: string;
  onItemNameChange: (value: string) => void;
  onRun: () => void;
  onRowChange: (row: RowInput) => void;
  onTaskNameChange: (value: string) => void;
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
        description="单个任务同样需要先确认物品标准形象"
        icon={<ImageSquare size={24} weight="duotone" />}
      />
      <div className="field-stack">
        <label htmlFor="single-task-name">任务名称</label>
        <input id="single-task-name" value={props.taskName} onChange={(event) => props.onTaskNameChange(event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="single-item-name">物品名称</label>
        <input id="single-item-name" value={props.itemName} onChange={(event) => props.onItemNameChange(event.target.value)} />
      </div>
      <div className="field-stack">
        <label htmlFor="single-standard-description">标准物品描述</label>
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
  mode: Mode;
  selectedItem: TaskItemView | null;
  onConfirmStandard: (versionId: string) => void;
  onContinue: () => void;
  onGenerateStandard: () => void;
  onRecompose: (item: TaskItemView) => void;
  onRegenerate: (item: TaskItemView) => void;
  onSelectItem: (itemId: string) => void;
}) {
  const task = props.activeTask;
  const canContinue = Boolean(task && task.workflow_version === 'v2' && task.active_standard_version_id && task.phase === 'complete' && task.success_count < task.total_count);

  return (
    <section className="result-workspace">
      <div className="result-header">
        <div>
          <span className="section-kicker">{props.mode === 'batch' ? '批量结果' : '单个结果'}</span>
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
      </div>

      {!task ? (
        <EmptyResult />
      ) : (
        <>
          <TaskMeter task={task} />
          {task.workflow_version === 'legacy' ? (
            <div className="legacy-notice">历史流程任务仅支持结果回看</div>
          ) : (
            <StandardReview
              busy={props.busy}
              task={task}
              onConfirm={props.onConfirmStandard}
              onGenerate={props.onGenerateStandard}
            />
          )}
          {(task.workflow_version === 'legacy' || task.active_standard_version_id) && (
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
      <div className="standard-copy">
        <span className="section-kicker">标准形象</span>
        <h3>{task.item_name}</h3>
        <p>{task.standard_description}</p>
        <div className="standard-meta">
              <StatusBadge status={generating ? 'standard_generating' : latest?.status || task.phase} />
          {latest && <span>版本 {latest.version_no}</span>}
          {active && <span>当前采用版本 {active.version_no}</span>}
        </div>
        {latest?.error && <p className="error-text">{latest.error}</p>}
        <div className="standard-actions">
          <button className="soft-button compact" onClick={onGenerate} disabled={busy || generating}>
            <ArrowClockwise size={16} weight="bold" />
            {latest ? '重新生成标准图' : '生成标准图'}
          </button>
          {latest?.status === 'ready' && (
            <button className="primary-button compact" onClick={() => onConfirm(latest.id)} disabled={busy}>
              <Check size={16} weight="bold" />
              确认并开始生成
            </button>
          )}
        </div>
      </div>
      <div className="standard-stage">
        {latest?.image_url ? <img src={latest.image_url} alt={`${task.item_name} 标准形象`} /> : <ImagePlaceholder status={generating ? 'running' : 'pending'} large />}
      </div>
    </section>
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
          <AttemptHistory item={item} />
        </>
      )}
    </motion.aside>
  );
}

function AttemptHistory({ item }: { item: TaskItemView }) {
  return (
    <div className="attempt-panel">
      <div className="gallery-head">
        <h3>调用历史</h3>
        <span>{item.attempts.length} 次</span>
      </div>
      <div className="attempt-list">
        {item.attempts.map((attempt) => (
          <div key={attempt.id} className="attempt-row">
            <div>
              <strong>第 {attempt.attempt_no} 次</strong>
              <StatusBadge status={attempt.status} />
              {attempt.stale && <span className="stale-label">旧标准版本</span>}
            </div>
            <p>{attempt.error || (attempt.image_url ? '图片已保存到本地' : '等待 Dify 返回')}</p>
            {attempt.duration_ms != null && <span>{Math.round(attempt.duration_ms / 1000)} 秒</span>}
          </div>
        ))}
        {!item.attempts.length && <div className="empty-line">暂无调用记录</div>}
      </div>
    </div>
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

function PreviewSummary({ preview }: { preview: ImportPreview | null }) {
  if (!preview) {
    return (
      <div className="preview-summary muted">
        <Table size={18} weight="bold" />
        <span>上传 Excel/CSV 后自动显示预览</span>
      </div>
    );
  }
  return (
    <div className="preview-block">
      <div className="preview-summary">
        <Table size={18} weight="bold" />
        <strong>解析到 {preview.rows.length} 行有效数据</strong>
      </div>
      {[...preview.errors, ...preview.warnings].map((item) => (
        <p className="preview-note" key={item}>{item}</p>
      ))}
      {preview.rows.length > 0 && (
        <div className="preview-table">
          <div className="preview-table-header">
            <span>序号</span>
            <strong>{preview.headers.image_name}</strong>
            <p>{preview.headers.item_description}</p>
          </div>
          {preview.rows.slice(0, 4).map((row, index) => (
            <div key={`${row.image_name}-${index}`}>
              <span>{index + 1}</span>
              <strong>{row.image_name}</strong>
              <p>{row.item_description}</p>
            </div>
          ))}
        </div>
      )}
    </div>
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

function defaultTaskName(kind: '批量' | '单个') {
  return `剑来设定集${kind}生图 ${new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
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
