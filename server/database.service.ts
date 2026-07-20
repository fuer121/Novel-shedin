import { Injectable, OnModuleInit } from '@nestjs/common';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

@Injectable()
export class DatabaseService implements OnModuleInit {
  private db!: Database.Database;

  onModuleInit(): void {
    const dbPath = process.env.DB_PATH || './data/app.sqlite';
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  get connection(): Database.Database {
    if (!this.db) this.onModuleInit();
    return this.db;
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS roles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        role_id TEXT NOT NULL DEFAULT 'admin' REFERENCES roles(id),
        name TEXT NOT NULL,
        source_type TEXT NOT NULL,
        status TEXT NOT NULL,
        total_count INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        item_name TEXT NOT NULL DEFAULT '',
        standard_description TEXT NOT NULL DEFAULT '',
        workflow_version TEXT NOT NULL DEFAULT 'legacy',
        phase TEXT NOT NULL DEFAULT 'legacy',
        active_standard_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_items (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        row_index INTEGER NOT NULL,
        image_name TEXT NOT NULL,
        item_description TEXT NOT NULL,
        visual_requirements TEXT NOT NULL,
        copywriting TEXT NOT NULL,
        status TEXT NOT NULL,
        current_attempt_id TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS generation_attempts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL REFERENCES task_items(id) ON DELETE CASCADE,
        attempt_no INTEGER NOT NULL,
        status TEXT NOT NULL,
        dify_run_id TEXT,
        source_image_url TEXT,
        image_mime TEXT,
        image_base64 TEXT,
        raw_response TEXT,
        error TEXT,
        duration_ms INTEGER,
        standard_version_id TEXT,
        illustration_source_url TEXT,
        illustration_mime TEXT,
        illustration_base64 TEXT,
        page_title TEXT,
        body_text TEXT,
        compose_status TEXT,
        compose_raw_response TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS standard_versions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        version_no INTEGER NOT NULL,
        status TEXT NOT NULL,
        dify_run_id TEXT,
        source_image_url TEXT,
        public_image_url TEXT,
        image_mime TEXT,
        image_base64 TEXT,
        visual_anchor_json TEXT,
        raw_response TEXT,
        error TEXT,
        duration_ms INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(task_id, version_no)
      );

      CREATE INDEX IF NOT EXISTS idx_task_items_task_id ON task_items(task_id);
      CREATE INDEX IF NOT EXISTS idx_generation_attempts_item_id ON generation_attempts(item_id);
      CREATE INDEX IF NOT EXISTS idx_generation_attempts_task_id ON generation_attempts(task_id);
      CREATE INDEX IF NOT EXISTS idx_standard_versions_task_id ON standard_versions(task_id);
    `);
    this.ensureRoleSchema();
    this.ensureThreeStageSchema();
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_role_updated ON tasks(role_id, updated_at)');
  }

  private ensureThreeStageSchema(): void {
    this.addColumns('tasks', [
      ["item_name", "TEXT NOT NULL DEFAULT ''"],
      ["standard_description", "TEXT NOT NULL DEFAULT ''"],
      ["workflow_version", "TEXT NOT NULL DEFAULT 'legacy'"],
      ["phase", "TEXT NOT NULL DEFAULT 'legacy'"],
      ["active_standard_version_id", "TEXT"],
    ]);
    this.addColumns('generation_attempts', [
      ['standard_version_id', 'TEXT'],
      ['illustration_source_url', 'TEXT'],
      ['illustration_mime', 'TEXT'],
      ['illustration_base64', 'TEXT'],
      ['page_title', 'TEXT'],
      ['body_text', 'TEXT'],
      ['compose_status', 'TEXT'],
      ['compose_raw_response', 'TEXT'],
    ]);
    this.db.prepare("UPDATE tasks SET workflow_version = 'legacy' WHERE workflow_version IS NULL OR workflow_version = ''").run();
    this.db.prepare("UPDATE tasks SET phase = 'legacy' WHERE phase IS NULL OR phase = ''").run();
  }

  private addColumns(table: string, columns: Array<[string, string]>): void {
    const existing = new Set((this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((column) => column.name));
    for (const [name, definition] of columns) {
      if (!existing.has(name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  }

  private ensureRoleSchema(): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT OR IGNORE INTO roles (id, name, created_at, updated_at)
      VALUES ('admin', 'admin', ?, ?)
    `).run(now, now);

    const taskColumns = this.db.prepare('PRAGMA table_info(tasks)').all() as Array<{ name: string }>;
    if (!taskColumns.some((column) => column.name === 'role_id')) {
      this.db.prepare("ALTER TABLE tasks ADD COLUMN role_id TEXT DEFAULT 'admin'").run();
    }
    this.db.prepare("UPDATE tasks SET role_id = 'admin' WHERE role_id IS NULL OR role_id = ''").run();
  }
}
