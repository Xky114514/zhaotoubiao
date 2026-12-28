"""全国公共资源交易平台本地下载设置。"""
import json
import math
import os
import subprocess
import sys
import tkinter as tk
from datetime import date, timedelta
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

from gd_tenders import ROOT, SETTINGS, options_to_args, saved_options, make_filters, code_for
from web.gd.query import PERIODS, STAGES, KEYWORD, LIMIT, PROVINCES, cities, platforms

BLUE = "#0969df"
INK = "#193352"
MUTED = "#536780"
BG = "#f1f5fa"
LOG = ROOT / "运行日志.txt"


def defaults():
    today = date.today()
    return {"province": "广东", "city": "不限", "platform": "不限", "info-type": "不限",
            "period": "近三月", "keyword": KEYWORD, "start": str(today-timedelta(days=7)),
            "end": str(today), "limit": str(LIMIT), "interval": "5",
            "output": str(ROOT), "all-files": False}


def validate(v):
    custom = v["period"] == "时间区间"
    try:
        make_filters(v["province"], v["city"], v["platform"], v["info-type"], v["period"],
                     v["start"] if custom else "", v["end"] if custom else "")
    except ValueError as exc:
        raise ValueError("请检查交易来源和发布时间，时间区间须在近一年内。") from exc
    if v["keyword"] != KEYWORD or not v["output"]:
        raise ValueError("搜索主题固定为食材配送，请填写保存目录")
    try:
        seconds, count = float(v["interval"]), int(v["limit"])
        if not 1 <= count <= LIMIT or seconds < 1 or not math.isfinite(seconds):
            raise ValueError
    except ValueError as exc:
        raise ValueError("公告条数须为 1 至 20，请求间隔至少为 1 秒") from exc
    path = Path(v["output"]).expanduser().resolve()
    path.mkdir(parents=True, exist_ok=True)
    v["output"] = str(path)


class Panel:
    def __init__(self, root):
        self.root = root
        root.title("全国公共资源交易平台 · 食材配送")
        root.configure(bg=BG)
        root.resizable(False, False)
        root.option_add("*Font", "{Microsoft YaHei UI} 10")
        style = ttk.Style()
        style.configure("TEntry", padding=5)
        settings = defaults()
        settings.update(saved_options())
        self.v = {k: (tk.BooleanVar if k == "all-files" else tk.StringVar)(root, value=x)
                  for k, x in settings.items()}
        header = tk.Frame(root, bg=BG)
        header.pack(fill="x", padx=22, pady=(14, 10))
        tk.Label(header, text="食材配送项目下载", font=("Microsoft YaHei UI", 15, "bold"),
                 bg=BG, fg=INK).pack(side="left")
        tk.Label(header, text="全国公共资源交易平台 · 省平台", bg=BG, fg=MUTED).pack(side="right")
        form = tk.Frame(root, bg="white", padx=16, pady=10)
        form.pack(fill="x", padx=20)
        form.columnconfigure(1, weight=1)

        def label(row, text):
            tk.Label(form, text=text, bg="white", fg=INK, width=9, anchor="w").grid(
                row=row, column=0, sticky="nw", pady=9)

        def line(row):
            frame = tk.Frame(form, bg="white")
            frame.grid(row=row, column=1, sticky="ew", pady=4)
            return frame

        def choices(row, key, items, columns, width):
            frame = line(row)
            buttons = []
            for i, value in enumerate(items):
                btn = tk.Button(frame, text=value, width=width, relief="flat", bd=0,
                                cursor="hand2", activebackground="#deedff", pady=4,
                                command=lambda x=value: self.v[key].set(x))
                btn.grid(row=i // columns, column=i % columns, padx=1, pady=1)
                buttons.append(btn)

            def paint(*_):
                for b in buttons:
                    active = b["text"] == self.v[key].get()
                    b.configure(bg=BLUE if active else "white", fg="white" if active else MUTED)
            self.v[key].trace_add("write", paint)
            paint()

        label(0, "交易来源")
        source = line(0)

        def selector(key, title, width):
            tk.Label(source, text=title, bg="white", fg=MUTED).pack(side="left")
            combo = ttk.Combobox(source, width=width, textvariable=self.v[key], state="readonly")
            combo.pack(side="left", padx=(4, 10))
            return combo

        province = selector("province", "省份", 9)
        province["values"] = ["不限", *PROVINCES.values()]
        city = selector("city", "市", 12)
        platform = selector("platform", "来源平台", 27)
        # Display platform names, but store the ID to distinguish duplicate names.
        self.platform_name = tk.StringVar(root)
        platform.configure(textvariable=self.platform_name)
        platform_codes = []

        def update_platforms(*_):
            p = code_for(self.v["province"].get(), PROVINCES)
            c = code_for(self.v["city"].get(), cities(p))
            options = platforms(p, c)
            platform_codes[:] = ["不限", *options.keys()]
            platform["values"] = ["不限", *(f"{name} ({k})" for k, name in options.items())]
            selected = self.v["platform"].get()
            platform.current(platform_codes.index(selected) if selected in platform_codes else 0)
            self.v["platform"].set(platform_codes[platform.current()])

        def update_cities(*_):
            p = code_for(self.v["province"].get(), PROVINCES)
            names = ["不限", *cities(p).values()]
            city["values"] = names
            if self.v["city"].get() not in names:
                self.v["city"].set("不限")
            update_platforms()

        platform.bind("<<ComboboxSelected>>", lambda _: self.v["platform"].set(platform_codes[platform.current()]))
        self.v["province"].trace_add("write", update_cities)
        self.v["city"].trace_add("write", update_platforms)
        self.update_cities = update_cities
        update_cities()
        label(1, "发布时间")
        choices(1, "period", PERIODS, 6, 11)
        custom = line(2)
        for key, caption in [("start", "起始日期"), ("end", "结束日期")]:
            tk.Label(custom, text=caption, bg="white", fg=MUTED).pack(side="left")
            ttk.Entry(custom, textvariable=self.v[key], width=14).pack(side="left", padx=(4, 15))
        tk.Label(custom, text="YYYY-MM-DD", bg="white", fg=MUTED).pack(side="left")

        def toggle(*_):
            if self.v["period"].get() == "时间区间":
                custom.grid()
            else:
                custom.grid_remove()
        self.v["period"].trace_add("write", toggle)
        toggle()
        label(3, "信息类型")
        choices(3, "info-type", STAGES, 3, 12)
        label(4, "搜索主题")
        ttk.Entry(line(4), textvariable=self.v["keyword"], state="readonly").pack(fill="x")
        label(5, "下载设置")
        nums = line(5)
        for key, text in [("limit", "前 N 条公告"), ("interval", "请求间隔（秒）")]:
            tk.Label(nums, text=text, bg="white", fg=MUTED).pack(side="left")
            ttk.Entry(nums, textvariable=self.v[key], width=6).pack(side="left", padx=(4, 18))
        label(6, "保存目录")
        output = line(6)
        ttk.Button(output, text="选择目录", command=self.browse).pack(side="right", padx=(8, 0))
        ttk.Entry(output, textvariable=self.v["output"]).pack(side="left", fill="x", expand=True)
        tk.Checkbutton(line(7), text="下载全部附件（含协议等）", variable=self.v["all-files"],
                       bg="white", fg=INK, activebackground="white").pack(side="left")
        footer = tk.Frame(root, bg=BG)
        footer.pack(fill="x", padx=20, pady=12)
        for title, fn in [("打开目录", self.open_folder), ("查看日志", self.log),
                          ("恢复默认", self.reset)]:
            ttk.Button(footer, text=title, command=fn).pack(side="left", padx=(0, 6))
        self.go = tk.Button(footer, text="保存并后台下载", command=self.launch, relief="flat",
                            bg=BLUE, fg="white", cursor="hand2", padx=18, pady=5)
        self.go.pack(side="right")
        ttk.Button(footer, text="仅保存设置", command=self.save).pack(side="right", padx=10)
        self.status = tk.StringVar(root, "按全国平台顺序保留最多 20 条。附件需登录或验证时请查看原文。")
        tk.Label(root, textvariable=self.status, fg=MUTED, bg=BG, anchor="w",
                 wraplength=690).pack(fill="x", padx=20, pady=(0, 12))

    def reset(self):
        for key, val in defaults().items():
            self.v[key].set(val)
        self.update_cities()
        self.status.set("已恢复默认值，点击保存后生效。")

    def browse(self):
        folder = filedialog.askdirectory(initialdir=self.v["output"].get())
        if folder:
            self.v["output"].set(folder)

    def open_folder(self):
        try:
            folder = Path(self.v["output"].get()).expanduser().resolve()
            folder.mkdir(parents=True, exist_ok=True)
            os.startfile(folder)
        except OSError as exc:
            messagebox.showerror("无法打开目录", str(exc))

    def log(self):
        if LOG.exists():
            os.startfile(LOG)
        else:
            self.status.set("暂无运行日志。")

    def save(self):
        values = {k: x.get().strip() if k != "all-files" else x.get() for k, x in self.v.items()}
        try:
            validate(values)
            ROOT.mkdir(parents=True, exist_ok=True)
            tmp = SETTINGS.with_suffix(".tmp")
            tmp.write_text(json.dumps(values, ensure_ascii=False, indent=2), "utf8")
            tmp.replace(SETTINGS)
            self.status.set("已保存。下次打开窗口或直接运行后台下载都会使用这些设置。")
            return values
        except (OSError, ValueError) as exc:
            messagebox.showerror("请检查设置", str(exc))

    def launch(self):
        values = self.save()
        if not values:
            return
        try:
            python = Path(sys.executable).with_name("pythonw.exe")
            self.worker = subprocess.Popen([python, Path(__file__).with_name("gd_tenders.py"),
                                            *options_to_args(values)], creationflags=subprocess.CREATE_NO_WINDOW)
        except OSError as exc:
            messagebox.showerror("启动失败", str(exc))
            return
        self.go.configure(state="disabled")
        self.status.set("正在后台下载，关闭本窗口不会中断任务。")
        self.poll()

    def poll(self):
        code = self.worker.poll()
        if code is None:
            self.root.after(500, self.poll)
            return
        self.go.configure(state="normal")
        msg = "任务结束，请查看运行日志。"
        if code == 0 and LOG.exists():
            with LOG.open("rb") as f:
                f.seek(max(0, LOG.stat().st_size - 1024))
                msg = f.read().decode("utf8", errors="replace").strip().split("\n")[-1]
        elif code:
            msg = "未能完成下载，请查看运行日志。"
        self.status.set(msg)


if __name__ == "__main__":
    window = tk.Tk()
    Panel(window)
    window.mainloop()
