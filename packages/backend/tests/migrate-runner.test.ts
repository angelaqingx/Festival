import { afterAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "bun";

interface ParityModule {
	normalizePgDumpForParity(sqlText: string): string;
}

interface MigrateModule {
	DEFAULT_MIGRATION_STATEMENT_TIMEOUT: string;
	computeMigrationChecksum(content: string): string;
	discoverMigrations(migrationsDir?: string): Array<{
		version: string;
		filename: string;
		path: string;
		sql: string;
		checksum: string;
	}>;
	resolveMigrationStatementTimeout(
		raw?: string,
		env?: Record<string, string | undefined>,
	): string;
	runMigrations(options?: {
		databaseUrl?: string;
		schema?: string;
		migrationsDir?: string;
		statementTimeout?: string;
	}): Promise<{ applied: string[]; skipped: string[] }>;
}

const { normalizePgDumpForParity } = (await import(
	resolve(import.meta.dir, "../../../scripts/check-schema-parity.ts")
)) as ParityModule;

const {
	DEFAULT_MIGRATION_STATEMENT_TIMEOUT,
	computeMigrationChecksum,
	discoverMigrations,
	resolveMigrationStatementTimeout,
	runMigrations,
} = (await import(
	resolve(import.meta.dir, "../../../scripts/migrate.ts")
)) as MigrateModule;

if (process.env.POSTGRES_INTEGRATION_URL && !process.env.DATABASE_URL) {
	process.env.DATABASE_URL = process.env.POSTGRES_INTEGRATION_URL;
}

const integrationTest = process.env.POSTGRES_INTEGRATION_URL ? test : test.skip;
const repoMigrationsDir = fileURLToPath(
	new URL("../../../database/migrations", import.meta.url),
);
const createdSchemas: string[] = [];
const namePartsMigration = "20261207000000_festival_child_name_parts.sql";
const legacyArchiveMigration =
	"20261207000000_add_festival_children_archived_at.sql";
const archiveMigration = "20261208000000_add_festival_children_archived_at.sql";
const deployedArchiveChecksum =
	"6aae5515ae824841539c67201328e7e34e301b8578d2bf4358fdfbd1adfde079";

function createTempDir(prefix: string): string {
	return mkdtempSync(join(tmpdir(), prefix));
}

function createTestSchemaName(prefix: string): string {
	const name = `${prefix}_${randomUUID().replaceAll("-", "")}`;
	createdSchemas.push(name);
	return name;
}

async function initializePerformerMigrationHistory(
	schema: string,
	dir: string,
	archiveFirst: boolean,
) {
	await sql.unsafe(`CREATE SCHEMA ${schema};
		CREATE TABLE ${schema}.festival_children (
			id text PRIMARY KEY, organization_id text NOT NULL,
			parent_customer_id text NOT NULL, display_name text NOT NULL
		);
		CREATE UNIQUE INDEX idx_festival_children_parent_name
			ON ${schema}.festival_children (organization_id, parent_customer_id, LOWER(display_name));`);
	const initial = archiveFirst ? legacyArchiveMigration : namePartsMigration;
	copyFileSync(
		join(
			repoMigrationsDir,
			archiveFirst ? archiveMigration : namePartsMigration,
		),
		join(dir, initial),
	);
	await runMigrations({ schema, migrationsDir: dir });
	if (archiveFirst) rmSync(join(dir, initial));
	for (const filename of [namePartsMigration, archiveMigration]) {
		copyFileSync(join(repoMigrationsDir, filename), join(dir, filename));
	}
}

function readPerformerMigrationLedger(schema: string) {
	return sql.unsafe<
		Array<{
			version: string;
			filename: string;
			checksum: string;
			applied_at: string;
		}>
	>(
		`SELECT version, filename, checksum, applied_at::text
		 FROM ${schema}.schema_migrations ORDER BY version`,
	);
}

function withStatementTimeoutUrl(baseUrl: string, timeout: string): string {
	const parsed = new URL(baseUrl);
	parsed.searchParams.set("options", `-c statement_timeout=${timeout}`);
	return parsed.toString();
}

async function probeActiveMigrationTimeout(
	statementTimeout?: string,
): Promise<string> {
	const baseUrl = process.env.POSTGRES_INTEGRATION_URL;
	if (!baseUrl) {
		throw new Error("POSTGRES_INTEGRATION_URL is required");
	}
	const databaseUrl = withStatementTimeoutUrl(baseUrl, "15s");
	const schema = createTestSchemaName("it_mig_timeout");
	const dir = createTempDir("mig-timeout-");
	try {
		await sql.unsafe(`CREATE SCHEMA ${schema}`);
		writeFileSync(
			join(dir, "20260101000000_timeout_probe.sql"),
			"CREATE TABLE orgs.timeout_probe AS SELECT current_setting('statement_timeout') AS active_timeout;\n",
			"utf8",
		);
		await runMigrations({
			databaseUrl,
			schema,
			migrationsDir: dir,
			statementTimeout,
		});
		const rows = await sql.unsafe(
			`SELECT active_timeout FROM ${schema}.timeout_probe`,
		);
		return String(rows[0]?.active_timeout ?? "");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

afterAll(async () => {
	for (const schema of createdSchemas) {
		await sql.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
	}
});

describe("migrate runner unit tests", () => {
	test("discoverMigrations sorts YYYYMMDDHHMMSS_*.sql and ignores README.md", () => {
		const dir = createTempDir("migrate-discover-");
		try {
			writeFileSync(join(dir, "README.md"), "# Migrations\n", "utf8");
			writeFileSync(
				join(dir, "20260102000000_second.sql"),
				"CREATE TABLE second (id INT);\n",
				"utf8",
			);
			writeFileSync(
				join(dir, "20260101000000_first.sql"),
				"CREATE TABLE first (id INT);\n",
				"utf8",
			);
			writeFileSync(join(dir, "notes.txt"), "ignore me\n", "utf8");

			const discovered = discoverMigrations(dir);
			expect(discovered.map((m) => m.filename)).toEqual([
				"20260101000000_first.sql",
				"20260102000000_second.sql",
			]);
			expect(discovered.map((m) => m.version)).toEqual([
				"20260101000000",
				"20260102000000",
			]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("discoverMigrations rejects psql \\copy and \\set meta-commands", () => {
		const copyDir = createTempDir("migrate-copy-");
		const setDir = createTempDir("migrate-set-");
		try {
			writeFileSync(
				join(copyDir, "20260101000000_seed.sql"),
				"\\copy items FROM 'items.csv' CSV;\n",
				"utf8",
			);
			expect(() => discoverMigrations(copyDir)).toThrow(/seed|\\copy|psql/i);

			writeFileSync(
				join(setDir, "20260101000000_set.sql"),
				"\\set ON_ERROR_STOP on\nCREATE TABLE items (id INT);\n",
				"utf8",
			);
			expect(() => discoverMigrations(setDir)).toThrow(/seed|\\set|psql/i);
		} finally {
			rmSync(copyDir, { recursive: true, force: true });
			rmSync(setDir, { recursive: true, force: true });
		}
	});

	test("database/migrations contains no \\copy seed files", () => {
		const migrations = discoverMigrations(repoMigrationsDir);
		expect(migrations.length).toBeGreaterThan(0);
		expect(
			migrations.some(
				(m) => m.filename === "20261109000000_load_pafe_concertos.sql",
			),
		).toBe(false);
	});

	test("computeMigrationChecksum normalizes CRLF to LF", () => {
		const lfSql = "CREATE TABLE items (\n  id TEXT PRIMARY KEY\n);\n";
		const crlfSql = "CREATE TABLE items (\r\n  id TEXT PRIMARY KEY\r\n);\r\n";

		const lfDigest = computeMigrationChecksum(lfSql);
		const crlfDigest = computeMigrationChecksum(crlfSql);

		expect(lfDigest).toBe(crlfDigest);
		expect(lfDigest).toMatch(/^[a-f0-9]{64}$/);
	});

	test("normalizePgDumpForParity strips dump noise and detects structural diffs", () => {
		const baseBody = [
			"CREATE TABLE orgs.organizations (",
			"    id text NOT NULL,",
			"    name text NOT NULL",
			");",
		].join("\n");

		const dumpA = [
			"-- PostgreSQL database dump",
			"\\restrict abc123",
			"SET statement_timeout = 0;",
			"SET lock_timeout = 0;",
			"CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;",
			baseBody,
			"\\unrestrict abc123",
		].join("\n");

		const dumpB = [
			"-- Dumped from database version 17.2",
			"\\restrict xyz789",
			"SET client_encoding = 'UTF8';",
			baseBody,
			"\\unrestrict xyz789",
		].join("\n");

		const dumpDiff = [
			"-- PostgreSQL database dump",
			"CREATE TABLE orgs.organizations (",
			"    id text NOT NULL,",
			"    name text NOT NULL,",
			"    slug text NOT NULL",
			");",
		].join("\n");

		expect(normalizePgDumpForParity(dumpA)).toBe(
			normalizePgDumpForParity(dumpB),
		);
		expect(normalizePgDumpForParity(dumpA)).not.toBe(
			normalizePgDumpForParity(dumpDiff),
		);
	});

	test("resolveMigrationStatementTimeout defaults to 5min when unset or whitespace", () => {
		expect(DEFAULT_MIGRATION_STATEMENT_TIMEOUT).toBe("5min");
		expect(resolveMigrationStatementTimeout(undefined, {})).toBe("5min");
		expect(resolveMigrationStatementTimeout("   ", {})).toBe("5min");
		expect(
			resolveMigrationStatementTimeout(undefined, {
				MIGRATION_STATEMENT_TIMEOUT: " \t ",
			}),
		).toBe("5min");
	});

	test("resolveMigrationStatementTimeout reads env and lets raw option override", () => {
		const env = { MIGRATION_STATEMENT_TIMEOUT: "10min" };
		expect(resolveMigrationStatementTimeout(undefined, env)).toBe("10min");
		expect(resolveMigrationStatementTimeout("3min", env)).toBe("3min");
	});

	test("resolveMigrationStatementTimeout accepts valid literals and trims whitespace", () => {
		for (const valid of ["0", "500ms", "30s", "5min", "2h"]) {
			expect(resolveMigrationStatementTimeout(valid, {})).toBe(valid);
		}
		expect(resolveMigrationStatementTimeout("  30s  ", {})).toBe("30s");
	});

	test("resolveMigrationStatementTimeout rejects malformed or SQL-unsafe values", () => {
		const invalidValues = ["15s; DROP TABLE x", "-5s", "15", "5m", "abc", "0s"];
		for (const invalid of invalidValues) {
			expect(() => resolveMigrationStatementTimeout(invalid, {})).toThrow(
				/Invalid migration statement_timeout/i,
			);
		}
	});
});

describe("migrate runner postgres integration tests", () => {
	for (const archiveFirst of [true, false]) {
		integrationTest(
			`reconciles retained performer migrations with ${archiveFirst ? "archive" : "name parts"} first`,
			async () => {
				const schema = createTestSchemaName("it_mig_performer");
				const dir = createTempDir("mig-performer-");
				try {
					await initializePerformerMigrationHistory(schema, dir, archiveFirst);
					const [original] = await readPerformerMigrationLedger(schema);
					if (archiveFirst) {
						expect(original).toMatchObject({
							version: "20261207000000",
							filename: legacyArchiveMigration,
							checksum: deployedArchiveChecksum,
						});
						await sql.unsafe(`INSERT INTO ${schema}.festival_children
							(id, organization_id, parent_customer_id, display_name, archived_at)
							VALUES ('active', 'org', 'parent', 'Avery Lane', NULL),
							       ('other', 'org', 'parent', 'Avery Lane', '2026-12-08T05:20:00Z')`);
					} else {
						await sql.unsafe(`INSERT INTO ${schema}.festival_children
							(id, organization_id, parent_customer_id, display_name, name_parts)
							VALUES ('active', 'org', 'parent', 'Avery Lane',
							        '{"firstName":"Avery","familyName":"Lane","nickName":""}'::jsonb),
							       ('other', 'org', 'parent', 'Previously Renamed', NULL)`);
					}

					expect(await runMigrations({ schema, migrationsDir: dir })).toEqual({
						applied: [archiveFirst ? namePartsMigration : archiveMigration],
						skipped: [archiveFirst ? archiveMigration : namePartsMigration],
					});
					const archiveTime = "2026-12-08T05:20:00.000Z";
					const performers = await sql.unsafe<
						Array<{
							id: string;
							display_name: string;
							name_parts: Record<string, string> | null;
							archived_at: string | null;
						}>
					>(`SELECT id, display_name, name_parts,
							to_char(archived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS archived_at
							FROM ${schema}.festival_children ORDER BY id`);
					expect(performers).toEqual([
						{
							id: "active",
							display_name: "Avery Lane",
							name_parts: archiveFirst
								? null
								: { firstName: "Avery", familyName: "Lane", nickName: "" },
							archived_at: null,
						},
						{
							id: "other",
							display_name: archiveFirst ? "Avery Lane" : "Previously Renamed",
							name_parts: null,
							archived_at: archiveFirst ? archiveTime : null,
						},
					]);
					await sql.unsafe(
						`INSERT INTO ${schema}.festival_children
						 (id, organization_id, parent_customer_id, display_name, archived_at)
						 VALUES ('archived-copy', 'org', 'parent', 'avery lane', $1)`,
						[archiveTime],
					);
					await expect(
						Promise.resolve(
							sql.unsafe(`INSERT INTO ${schema}.festival_children
							(id, organization_id, parent_customer_id, display_name)
							VALUES ('active-copy', 'org', 'parent', 'AVERY LANE')`),
						),
					).rejects.toThrow(/duplicate key/i);

					const ledger = await readPerformerMigrationLedger(schema);
					expect(ledger).toHaveLength(2);
					expect(
						ledger.map(({ version, filename, checksum }) => ({
							version,
							filename,
							checksum,
						})),
					).toEqual(
						discoverMigrations(dir).map(({ version, filename, checksum }) => ({
							version,
							filename,
							checksum,
						})),
					);
					expect(ledger[archiveFirst ? 1 : 0].applied_at).toBe(
						original.applied_at,
					);
					expect(await runMigrations({ schema, migrationsDir: dir })).toEqual({
						applied: [],
						skipped: [namePartsMigration, archiveMigration],
					});
					expect(await readPerformerMigrationLedger(schema)).toEqual(ledger);
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			},
		);
	}

	for (const collision of [
		"an unknown legacy checksum",
		"the name-parts checksum on the legacy archive entry",
		"an occupied archive version",
	]) {
		integrationTest(
			`refuses performer migration reconciliation with ${collision}`,
			async () => {
				const schema = createTestSchemaName("it_mig_collision");
				const dir = createTempDir("mig-collision-");
				try {
					await initializePerformerMigrationHistory(schema, dir, true);
					const occupiedTarget = collision === "an occupied archive version";
					const checksum =
						collision === "the name-parts checksum on the legacy archive entry"
							? discoverMigrations(dir)[0].checksum
							: "0".repeat(64);
					if (occupiedTarget) {
						await sql.unsafe(
							`INSERT INTO ${schema}.schema_migrations (version, filename, checksum)
							 VALUES ('20261208000000', $1, $2)`,
							[archiveMigration, checksum],
						);
					} else {
						await sql.unsafe(
							`UPDATE ${schema}.schema_migrations SET checksum = $1 WHERE version = '20261207000000'`,
							[checksum],
						);
					}
					const ledger = await readPerformerMigrationLedger(schema);
					await expect(
						runMigrations({ schema, migrationsDir: dir }),
					).rejects.toThrow(occupiedTarget ? /already occupied/i : /checksum/i);
					expect(await readPerformerMigrationLedger(schema)).toEqual(ledger);
					const [{ present }] = await sql.unsafe<Array<{ present: boolean }>>(
						`SELECT EXISTS (
							SELECT 1 FROM information_schema.columns WHERE table_schema = $1
								AND table_name = 'festival_children' AND column_name = 'name_parts'
						) AS present`,
						[schema],
					);
					expect(present).toBe(false);
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			},
		);
	}

	for (const mismatch of [
		"a missing canonical archive file",
		"a modified canonical archive file",
	]) {
		integrationTest(
			`refuses performer migration reconciliation with ${mismatch}`,
			async () => {
				const schema = createTestSchemaName("it_mig_canonical");
				const dir = createTempDir("mig-canonical-");
				try {
					await initializePerformerMigrationHistory(schema, dir, true);
					if (mismatch === "a missing canonical archive file") {
						rmSync(join(dir, archiveMigration));
					} else {
						writeFileSync(
							join(dir, archiveMigration),
							"ALTER TABLE orgs.festival_children ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;\n-- modified\n",
							"utf8",
						);
					}
					const ledger = await readPerformerMigrationLedger(schema);
					await expect(
						runMigrations({ schema, migrationsDir: dir }),
					).rejects.toThrow(/both exact canonical migration files/i);
					expect(await readPerformerMigrationLedger(schema)).toEqual(ledger);
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			},
		);
	}

	integrationTest(
		"rolls back legacy archive ledger relocation when name-parts SQL fails mid-transaction",
		async () => {
			const schema = createTestSchemaName("it_mig_rollback");
			const dir = createTempDir("mig-rollback-");
			try {
				await initializePerformerMigrationHistory(schema, dir, true);
				const ledger = await readPerformerMigrationLedger(schema);
				await sql.unsafe(`DROP TABLE ${schema}.festival_children`);
				await expect(
					runMigrations({ schema, migrationsDir: dir }),
				).rejects.toThrow(/festival_children/i);
				const afterLedger = await readPerformerMigrationLedger(schema);
				expect(afterLedger).toEqual(ledger);
				expect(afterLedger).toHaveLength(1);
				expect(afterLedger[0]).toMatchObject({
					version: "20261207000000",
					filename: legacyArchiveMigration,
					checksum: deployedArchiveChecksum,
				});
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);

	integrationTest(
		"fresh run applies migrations and records SHA-256 checksums",
		async () => {
			const schema = createTestSchemaName("it_mig_fresh");
			const dir = createTempDir("mig-fresh-");
			try {
				await sql.unsafe(`CREATE SCHEMA ${schema}`);
				const sql1 = "CREATE TABLE orgs.items (id TEXT PRIMARY KEY);\n";
				const sql2 = "ALTER TABLE orgs.items ADD COLUMN note TEXT;\n";
				writeFileSync(join(dir, "20260101000000_items.sql"), sql1, "utf8");
				writeFileSync(join(dir, "20260102000000_note.sql"), sql2, "utf8");

				await runMigrations({ schema, migrationsDir: dir });

				const rows = await sql.unsafe(
					`SELECT version, checksum FROM ${schema}.schema_migrations ORDER BY version`,
				);
				expect(rows).toEqual([
					{
						version: "20260101000000",
						checksum: computeMigrationChecksum(sql1),
					},
					{
						version: "20260102000000",
						checksum: computeMigrationChecksum(sql2),
					},
				]);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);

	integrationTest(
		"idempotent re-run skips already-applied migrations",
		async () => {
			const schema = createTestSchemaName("it_mig_idem");
			const dir = createTempDir("mig-idem-");
			try {
				await sql.unsafe(`CREATE SCHEMA ${schema}`);
				writeFileSync(
					join(dir, "20260101000000_items.sql"),
					"CREATE TABLE orgs.items (id TEXT PRIMARY KEY);\n",
					"utf8",
				);

				await runMigrations({ schema, migrationsDir: dir });
				const firstRun = await sql.unsafe(
					`SELECT version, checksum, applied_at FROM ${schema}.schema_migrations`,
				);

				await runMigrations({ schema, migrationsDir: dir });
				const secondRun = await sql.unsafe(
					`SELECT version, checksum, applied_at FROM ${schema}.schema_migrations`,
				);

				expect(secondRun).toEqual(firstRun);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);

	integrationTest(
		"rejects checksum mismatch and aborts without applying later migrations",
		async () => {
			const schema = createTestSchemaName("it_mig_chk");
			const dir = createTempDir("mig-chk-");
			try {
				await sql.unsafe(`CREATE SCHEMA ${schema}`);
				writeFileSync(
					join(dir, "20260101000000_items.sql"),
					"CREATE TABLE orgs.items (id TEXT PRIMARY KEY);\n",
					"utf8",
				);
				await runMigrations({ schema, migrationsDir: dir });

				writeFileSync(
					join(dir, "20260101000000_items.sql"),
					"CREATE TABLE orgs.items (id TEXT PRIMARY KEY, tampered INT);\n",
					"utf8",
				);
				writeFileSync(
					join(dir, "20260102000000_later.sql"),
					"CREATE TABLE orgs.later_table (id INT);\n",
					"utf8",
				);

				await expect(
					runMigrations({ schema, migrationsDir: dir }),
				).rejects.toThrow(/checksum/i);

				const reg = await sql.unsafe("SELECT to_regclass($1) AS later_table", [
					`${schema}.later_table`,
				]);
				expect(reg[0]?.later_table).toBeNull();
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);

	integrationTest(
		"serializes concurrent runMigrations calls via advisory lock",
		async () => {
			const schema = createTestSchemaName("it_mig_lock");
			const dir = createTempDir("mig-lock-");
			try {
				await sql.unsafe(`CREATE SCHEMA ${schema}`);
				writeFileSync(
					join(dir, "20260101000000_items.sql"),
					"CREATE TABLE orgs.items (id TEXT PRIMARY KEY);\n",
					"utf8",
				);
				writeFileSync(
					join(dir, "20260102000000_note.sql"),
					"ALTER TABLE orgs.items ADD COLUMN note TEXT;\n",
					"utf8",
				);

				await Promise.all([
					runMigrations({ schema, migrationsDir: dir }),
					runMigrations({ schema, migrationsDir: dir }),
				]);

				const rows = await sql.unsafe(
					`SELECT version FROM ${schema}.schema_migrations ORDER BY version`,
				);
				expect(rows).toEqual([
					{ version: "20260101000000" },
					{ version: "20260102000000" },
				]);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);

	integrationTest(
		"overrides tight 15s connection statement_timeout with 5min default and custom timeout",
		async () => {
			expect(await probeActiveMigrationTimeout()).toBe("5min");
			expect(await probeActiveMigrationTimeout("7min")).toBe("7min");
		},
	);
});
