package com.codex.moneymate

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.util.Currency
import java.util.Locale

object LedgerRules {
    @JvmStatic
    fun currencyCode(value: String?): String? {
        val code = value?.trim()?.uppercase(Locale.ROOT) ?: return null
        return runCatching { Currency.getInstance(code).currencyCode }.getOrNull()
    }

    @JvmStatic
    fun difference(actual: Double, calculated: Double): Double {
        require(actual.isFinite() && calculated.isFinite())
        return BigDecimal.valueOf(actual).subtract(BigDecimal.valueOf(calculated))
            .setScale(2, RoundingMode.HALF_UP).toDouble()
    }

    @JvmStatic
    fun due(first: LocalDate, frequency: String, occurrence: Int): LocalDate =
        if (frequency == "weekly") first.plusWeeks(occurrence.toLong()) else first.plusMonths(occurrence.toLong())

    @JvmStatic
    fun rate(sent: Double, received: Double): String =
        BigDecimal.valueOf(received).divide(BigDecimal.valueOf(sent), 10, RoundingMode.HALF_UP)
            .stripTrailingZeros().toPlainString()
}
