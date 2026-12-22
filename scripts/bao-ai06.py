"""BAO-AI06. Run against a local Next production build with a disposable PostgreSQL DB."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / ".local/bao-ai06"
OUT = WORK / "output/playwright"
BASE = "http://127.0.0.1:29624"
CLI = os.environ.get("PWCLI") or shutil.which("playwright-cli")
ROLES = {"ADMIN": "Quản trị viên", "REVIEWER": "Người duyệt", "EDITOR": "Biên tập viên"}


def cli(*args):
    result = subprocess.run(
        [CLI, "--session", f"bao-{os.getpid()}", *args],
        capture_output=True, text=True, timeout=60, cwd=WORK,
    )
    if result.returncode or "### Error" in result.stdout:
        # Never copy cookies from the private state file into the report.
        raise RuntimeError(f"Playwright failed at {args[0]}")
    return result.stdout


def snapshot(*required):
    until = time.monotonic() + 10
    while time.monotonic() < until:
        tree = cli("snapshot")
        if all(part in tree for part in required):
            return tree
        time.sleep(0.1)
    raise AssertionError(f"Missing UI text: {[part for part in required if part not in tree]}")


def ref(tree, label):
    match = re.search(re.escape(label) + r"[^\n]*?\[ref=([a-z0-9]+)\]", tree)
    assert match, label
    return match[1]


def select(tree, label, value):
    cli("select", ref(tree, f'combobox "{label}"'), value)


def values(expression):
    output = cli("eval", "() => " + expression)
    return json.JSONDecoder().raw_decode(output.split("### Result\n", 1)[1])[0]


def capture(name):
    assert values("document.documentElement.scrollWidth - innerWidth") <= 1, name
    cli("screenshot", "--full-page", "--filename=output/playwright/" + name + ".png")
    assert (OUT / (name + ".png")).stat().st_size > 5000


def permissions(tree, role, blocked):
    approve = 'button "Duyệt để gửi"'
    if role == "EDITOR":
        assert "Chỉ người duyệt hoặc quản trị viên" in tree
        for action in (approve, 'button "Sửa reply"', 'button "Từ chối"'):
            assert action not in tree
    else:
        button = next(line for line in tree.splitlines() if approve in line)
        assert ("[disabled]" in button) == blocked
        assert 'button "Sửa reply"' in tree and 'button "Từ chối"' in tree


def check(role, width, height):
    label = f"{role.lower()}-{width}"
    cli("resize", str(width), str(height))
    cli("goto", BASE + "/replies")
    tree = snapshot("Demo · Giả lập", ROLES[role], "demo-cau-01", "demo-tin-02")
    if width == 1440:
        assert "28 workflow" in tree
    select(tree, "Kênh", "COMMENT")
    tree = snapshot("Nguồn khi soạn phản hồi", "Hỏi thông tin", "Trung tính", "Thấp", "Bán tự động")
    assert "demo-tin-02" not in tree
    cli("click", ref(tree, 'generic "Nguồn khi soạn phản hồi (1)"'))
    tree = snapshot("Giờ mở cửa của Hiên", "v2", "FAQ 01", "demo-faq-v2", "Lý do chờ duyệt")
    assert tree.count("Hiên mở cửa từ 7h đến 21h mỗi ngày.") == 2
    permissions(tree, role, False)
    capture(label + "-source")
    if role != "EDITOR":
        cli("click", ref(tree, 'button "Sửa reply"'))
        edit = snapshot("Nội dung reply")
        cli("click", ref(edit, 'button "Hủy"'))
    select(snapshot("Lý do chờ duyệt"), "Kênh", "MESSENGER")
    tree = snapshot("Ollama không trả lời kịp", "Đã chặn gửi", "demo-tin-02")
    assert "demo-cau-01" not in tree
    permissions(tree, role, True)
    capture(label + "-timeout")
    if role == "REVIEWER":
        select(tree, "Trạng thái duyệt", "REJECTED")
        loading = snapshot("Đang tải hàng duyệt trả lời")
        assert "demo-tin-02" not in loading
        capture(label + "-loading")
        empty = snapshot("Không có quyết định phản hồi nào khớp bộ lọc.")
        capture(label + "-empty")
        select(empty, "Trạng thái duyệt", "APPROVED")
        error = snapshot("Giả lập lỗi tải danh sách")
        assert "alert" in error and "Duyệt để gửi" not in error
        capture(label + "-error")
        select(error, "Trạng thái duyệt", "PENDING")
        permissions(snapshot("Đã chặn gửi"), role, True)
    cli("goto", BASE + "/settings/ai")
    usage = snapshot("LOCAL_UNAVAILABLE", "gemini-simulated", "LOCAL_TIMEOUT", ROLES[role])
    assert "3 thành công" in usage and "1 lỗi" in usage
    totals = values("Array.from(document.querySelectorAll('#usage dl:first-of-type dd'), x => x.innerText)")
    assert totals[:4] == ["4", "4.250 ms", "1", "Chưa đủ dữ liệu"], totals
    capture(label + "-usage")
    print(f"PASS {label} source, permissions, blocked timeout, usage, overflow" +
          (", loading, empty, error, recovery" if role == "REVIEWER" else ""), flush=True)


def main():
    if not __debug__ or not CLI or not shutil.which("npx"):
        raise SystemExit("Use Python without -O, npx and Playwright CLI (or set PWCLI)")
    os.umask(0o077)
    OUT.mkdir(parents=True, exist_ok=True)
    browser = {"browserName": "chromium", "launchOptions": {"headless": True}}
    if os.getenv("CHROMIUM_PATH"):
        browser["launchOptions"]["executablePath"] = os.environ["CHROMIUM_PATH"]
    (WORK / "pwconfig.json").write_text(json.dumps({"browser": browser, "outputDir": "./output/playwright"}))
    server = subprocess.Popen(["node", "scripts/bao-ai06-demo.mjs"], cwd=ROOT / "backend",
                              stdout=subprocess.PIPE, text=True)
    opened = False
    try:
        ready = server.stdout.readline().strip()
        assert ready.startswith("READY "), "Demo API did not start"
        states = Path(ready[6:])
        cli("open", "about:blank", "--config=pwconfig.json")
        opened = True
        for role in ROLES:
            cli("state-load", str(states / (role + ".json")))
            for size in [(1440, 1024), (390, 844)]:
                check(role, *size)
    finally:
        server.terminate()
        server.wait(timeout=15)
        if opened:
            cli("close")
    assert server.returncode == 0 and not states.exists()
    print("PASS 6 role / viewport checks; fixture cleaned up")


if __name__ == "__main__":
    main()
