"use strict";

const MIGRATION_FILE_PATTERN = /^(?:\d{3}|20\d{6})_[a-z0-9][a-z0-9_-]*\.sql$/i;

function isMigrationFile(fileName) {
    return (
        typeof fileName === "string" &&
        MIGRATION_FILE_PATTERN.test(fileName) &&
        !/_verify\.sql$/i.test(fileName)
    );
}

function splitSqlStatements(sql) {
    const source = String(sql || "");
    const statements = [];
    let current = "";
    let state = "normal";
    let blockDepth = 0;
    let dollarTag = null;
    let escapeString = false;

    for (let i = 0; i < source.length; i += 1) {
        const char = source[i];
        const next = source[i + 1];

        if (state === "line-comment") {
            current += char;
            if (char === "\n") state = "normal";
            continue;
        }

        if (state === "block-comment") {
            current += char;
            if (char === "/" && next === "*") {
                current += next;
                blockDepth += 1;
                i += 1;
            } else if (char === "*" && next === "/") {
                current += next;
                blockDepth -= 1;
                i += 1;
                if (blockDepth === 0) state = "normal";
            }
            continue;
        }

        if (state === "single-quote") {
            current += char;
            if (escapeString && char === "\\") {
                if (next !== undefined) {
                    current += next;
                    i += 1;
                }
            } else if (char === "'" && next === "'") {
                current += next;
                i += 1;
            } else if (char === "'") {
                state = "normal";
                escapeString = false;
            }
            continue;
        }

        if (state === "double-quote") {
            current += char;
            if (char === '"' && next === '"') {
                current += next;
                i += 1;
            } else if (char === '"') {
                state = "normal";
            }
            continue;
        }

        if (state === "dollar-quote") {
            if (source.startsWith(dollarTag, i)) {
                current += dollarTag;
                i += dollarTag.length - 1;
                state = "normal";
                dollarTag = null;
            } else {
                current += char;
            }
            continue;
        }

        if (char === "-" && next === "-") {
            current += "--";
            i += 1;
            state = "line-comment";
            continue;
        }

        if (char === "/" && next === "*") {
            current += "/*";
            i += 1;
            blockDepth = 1;
            state = "block-comment";
            continue;
        }

        if (char === "'") {
            const previous = source[i - 1];
            const beforePrevious = source[i - 2];
            escapeString = (previous === "E" || previous === "e") &&
                (beforePrevious === undefined || !/[a-z0-9_$]/i.test(beforePrevious));
            current += char;
            state = "single-quote";
            continue;
        }

        if (char === '"') {
            current += char;
            state = "double-quote";
            continue;
        }

        if (char === "$") {
            const match = source.slice(i).match(/^\$(?:[a-z_][a-z0-9_]*)?\$/i);
            if (match) {
                dollarTag = match[0];
                current += dollarTag;
                i += dollarTag.length - 1;
                state = "dollar-quote";
                continue;
            }
        }

        current += char;
        if (char === ";") {
            if (current.trim()) statements.push(current);
            current = "";
        }
    }

    if (current.trim()) statements.push(current);
    return statements;
}

function removeSqlComments(statement) {
    const source = String(statement);
    let index = 0;

    // Skip leading comments with PostgreSQL's nested block-comment rules.
    while (index < source.length) {
        while (/\s/.test(source[index] || "")) index += 1;

        if (source.startsWith("--", index)) {
            const newline = source.indexOf("\n", index + 2);
            index = newline === -1 ? source.length : newline + 1;
            continue;
        }

        if (source.startsWith("/*", index)) {
            index += 2;
            let depth = 1;
            while (index < source.length && depth > 0) {
                if (source.startsWith("/*", index)) {
                    depth += 1;
                    index += 2;
                } else if (source.startsWith("*/", index)) {
                    depth -= 1;
                    index += 2;
                } else {
                    index += 1;
                }
            }
            continue;
        }

        break;
    }

    return source.slice(index)
        .replace(/--[^\r\n]*/g, "")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .trim();
}

function isTransactionControlStatement(statement) {
    const normalized = removeSqlComments(statement)
        .replace(/;\s*$/, "")
        .trim();

    return /^(?:BEGIN|COMMIT|END|ROLLBACK)(?:\s+(?:WORK|TRANSACTION))?$/i.test(normalized);
}

function assertTransactionCompatibleSql(sql) {
    const unsupported = [
        /^(?:CREATE|DROP)\s+INDEX\s+CONCURRENTLY\b/i,
        /^VACUUM\b/i,
        /^(?:CREATE|DROP)\s+DATABASE\b/i,
        /^ALTER\s+SYSTEM\b/i,
        /^REINDEX\b[\s\S]*\bCONCURRENTLY\b/i,
        /^REFRESH\s+MATERIALIZED\s+VIEW\s+CONCURRENTLY\b/i,
        /^(?:CREATE|DROP)\s+TABLESPACE\b/i
    ];

    for (const statement of splitSqlStatements(sql)) {
        const normalized = removeSqlComments(statement).replace(/;\s*$/, "").trim();
        if (unsupported.some((pattern) => pattern.test(normalized))) {
            throw new Error("MIGRATION_NON_TRANSACTIONAL_STATEMENT");
        }
    }
    return true;
}

function normalizeMigrationSql(sql) {
    assertTransactionCompatibleSql(sql);
    return splitSqlStatements(sql)
        .filter((statement) => !isTransactionControlStatement(statement))
        .map((statement) => statement.trim())
        .filter((statement) => removeSqlComments(statement).replace(/;\s*$/, "").trim())
        .join("\n");
}

function listMigrationFiles(fileNames) {
    return fileNames.filter(isMigrationFile).sort();
}

module.exports = {
    isMigrationFile,
    splitSqlStatements,
    isTransactionControlStatement,
    assertTransactionCompatibleSql,
    normalizeMigrationSql,
    listMigrationFiles
};
