package com.codex.moneymate;

import org.junit.Test;
import static org.junit.Assert.assertEquals;

public class TransactionScopesTest {
    @Test public void weeklyRangesCrossMonthsAndYearsWithoutExtraDays() {
        String[][] cases = {{"2026-05-01", "2026-04-27", "2026-05-03"},
                {"2027-01-01", "2026-12-28", "2027-01-03"},
                {"2026-03-01", "2026-02-23", "2026-03-01"}};
        for (String[] row : cases) {
            TransactionRange range = TransactionScopes.range("semanal", row[0], row[0]);
            assertEquals(row[1], range.start);
            assertEquals(row[2], range.end);
        }
    }
}
