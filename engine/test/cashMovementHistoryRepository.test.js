"use strict";

const { createAccountingPostgresRepository } = require("../adapters/accounting/postgres/repository");

describe("account cash movement history repository", () => {
    test("queries only posted deposit and withdrawal journals with a bounded limit", async () => {
        const postgres = {
            query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
        };
        const repository = createAccountingPostgresRepository({ postgres });
        const result = await repository.listCashMovementsForBook({ bookId: "book-1", limit: 25 });
        expect(result).toEqual([]);
        expect(postgres.query).toHaveBeenCalledTimes(1);
        const [sql, values] = postgres.query.mock.calls[0];
        expect(sql).toContain("j.event_type IN ('DEPOSIT', 'WITHDRAWAL')");
        expect(sql).toContain("ORDER BY j.posted_at DESC, j.journal_id DESC");
        expect(sql).toContain("LIMIT $2");
        expect(values).toEqual(["book-1", 25]);
    });

    test("rejects invalid history limits", async () => {
        const postgres = { query: jest.fn() };
        const repository = createAccountingPostgresRepository({ postgres });
        await expect(repository.listCashMovementsForBook({ bookId: "book-1", limit: 1000 }))
            .rejects.toMatchObject({ code: "ACCOUNTING_PERSISTENCE_DATA_INVALID" });
        expect(postgres.query).not.toHaveBeenCalled();
    });
});
