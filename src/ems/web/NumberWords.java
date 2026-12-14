package ems.web;

/** Converts rupee amounts to words using the Indian numbering system (lakh, crore). */
public final class NumberWords {

    private static final String[] ONES = {
        "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
        "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen",
        "Eighteen", "Nineteen",
    };
    private static final String[] TENS = {
        "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety",
    };

    private NumberWords() {
    }

    /** e.g. 43800.50 -> "Forty Three Thousand Eight Hundred Rupees and Fifty Paise Only". */
    public static String rupees(double amount) {
        long paiseTotal = Math.round(Math.abs(amount) * 100);
        long rupees = paiseTotal / 100;
        long paise = paiseTotal % 100;
        StringBuilder sb = new StringBuilder();
        sb.append(rupees == 0 ? "Zero" : words(rupees)).append(rupees == 1 ? " Rupee" : " Rupees");
        if (paise > 0) {
            sb.append(" and ").append(words(paise)).append(" Paise");
        }
        return sb.append(" Only").toString();
    }

    static String words(long n) {
        StringBuilder sb = new StringBuilder();
        long crore = n / 10_000_000;
        n %= 10_000_000;
        long lakh = n / 100_000;
        n %= 100_000;
        long thousand = n / 1000;
        n %= 1000;
        long hundred = n / 100;
        n %= 100;
        if (crore > 0) append(sb, words(crore) + " Crore");
        if (lakh > 0) append(sb, belowHundred(lakh) + " Lakh");
        if (thousand > 0) append(sb, belowHundred(thousand) + " Thousand");
        if (hundred > 0) append(sb, ONES[(int) hundred] + " Hundred");
        if (n > 0) append(sb, belowHundred(n));
        return sb.toString();
    }

    private static String belowHundred(long n) {
        if (n < 20) {
            return ONES[(int) n];
        }
        String tens = TENS[(int) (n / 10)];
        return n % 10 == 0 ? tens : tens + " " + ONES[(int) (n % 10)];
    }

    private static void append(StringBuilder sb, String part) {
        if (sb.length() > 0) {
            sb.append(' ');
        }
        sb.append(part);
    }
}
