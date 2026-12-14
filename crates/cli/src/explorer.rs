//! Double-clicked in Explorer, the command line would print its help and close at once: a black window
//! flashing by, taken for the app that didn't start.

use nexttodo_core::tr;
use std::io::Write;
use std::process::ExitCode;
use windows_sys::Win32::System::Console::GetConsoleProcessList;

/// Whether this is alone in its console: one made for it, as Explorer makes, not a terminal's.
pub fn alone() -> bool {
    let mut ids = [0u32; 2];
    #[expect(unsafe_code, reason = "a Win32 call, which windows-sys marks unsafe")]
    // SAFETY: it writes at most as many ids as it is told `ids` holds.
    let attached = unsafe { GetConsoleProcessList(ids.as_mut_ptr(), ids.len() as u32) };
    attached == 1
}

/// Says what this is, and keeps the window open till Enter is pressed.
pub fn explain() -> ExitCode {
    println!(
        "{}",
        tr!("这是 NextTodo 的命令行工具，在终端里使用，也可以交给 agent 使用，见 https://juniexd.github.io/NextTodo/guide/agent")
    );
    println!("{}", tr!("要使用 NextTodo App，请下载并运行 NextTodo-windows-x64-setup.exe。"));
    print!("\n{}", tr!("按回车键关闭"));
    let waited = std::io::stdout().flush().and_then(|()| std::io::stdin().read_line(&mut String::new()));
    if waited.is_ok() { ExitCode::SUCCESS } else { ExitCode::FAILURE }
}
