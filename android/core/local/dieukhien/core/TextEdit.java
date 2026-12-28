package local.dieukhien.core;

import java.text.BreakIterator;

/** Một ô chữ và chỗ con trỏ. Tính sẵn kết quả của cả loạt gõ, xóa rồi mới đưa vào ô một lần. */
public final class TextEdit {
    public String text;
    public int from, to;

    /** Vị trí con trỏ không rõ (-1) thì coi như ở cuối. */
    public TextEdit(String text, int a, int b) {
        this.text = text;
        int n = text.length();
        from = a < 0 || b < 0 ? n : Math.min(n, Math.min(a, b));
        to = a < 0 || b < 0 ? n : Math.min(n, Math.max(a, b));
    }

    public void insert(String s) {
        text = text.substring(0, from) + s + text.substring(to);
        from = to = from + s.length();
    }

    /** Xóa phần đang bôi đen, hoặc một chữ trước con trỏ. "ế" gõ bằng mấy ký tự ghép vẫn là một chữ. */
    public void delete() {
        if (from == to) from -= lastLetter(text.substring(0, from));
        text = text.substring(0, from) + text.substring(to);
        to = from;
    }

    public void move(int step) {
        if (from != to) { from = to = step < 0 ? from : to; return; }
        if (step < 0) from -= lastLetter(text.substring(0, from));
        else {
            BreakIterator b = BreakIterator.getCharacterInstance();
            b.setText(text);
            from = from >= text.length() ? from : b.following(from);
        }
        to = from;
    }

    /** Số ký tự của chữ cuối cùng. */
    public static int lastLetter(String s) {
        if (s.isEmpty()) return 0;
        BreakIterator b = BreakIterator.getCharacterInstance();
        b.setText(s);
        return s.length() - b.preceding(s.length());
    }

    /** Phần đầu giống nhau của hai chuỗi, không cắt đôi một biểu tượng cảm xúc. */
    public static int same(String a, String b) {
        int n = 0;
        while (n < a.length() && n < b.length() && a.charAt(n) == b.charAt(n)) n++;
        return n > 0 && Character.isHighSurrogate(a.charAt(n - 1)) ? n - 1 : n;
    }
}
