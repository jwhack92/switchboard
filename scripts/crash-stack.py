"""Runs a program on Windows and, when it crashes, prints the stack of the thread that did.

    python scripts/crash-stack.py <program.exe> [arguments ...]

    python scripts/crash-stack.py node.exe --test test/some.test.js
    python scripts/crash-stack.py node_modules/electron/dist/electron.exe .

For exit codes such as 3221225477 (0xC0000005, a bad address) and 3221226505
(0xC0000409, stopped by the program itself), of which nothing else says where
they come from. Only Python 3 on 64-bit Windows is needed, no debugger. The
program runs as a debugged one: slower, and with other timing. Programs that it
starts are not watched.

Each line is module+offset and the nearest name known for it. Without the debug
files of a module that is an exported name and can be far off: the module and
the names of Windows are what to go by. After the stack is printed the program is
ended. Exit code: that of the program, or
1 after a crash.
"""
import ctypes as C
import subprocess
import sys
from ctypes import wintypes as W

BAD_ADDRESS, STOPPED_ITSELF, BREAKPOINT, BREAKPOINT_32 = 0xC0000005, 0xC0000409, 0x80000003, 0x4000001F
GO_ON, NOT_HANDLED = 0x00010002, 0x80010001
DEBUG_ONLY_THIS_PROCESS = 0x2
EXCEPTION, PROCESS_ENDED = 1, 5
MACHINE_AMD64, CONTEXT_ALL, FLAT = 0x8664, 0x10000F, 3
MOST_FRAMES = 45


class StartupInfo(C.Structure):
    _fields_ = [('cb', W.DWORD), ('names', C.c_void_p * 3), ('sizes', W.DWORD * 8), ('show', W.WORD * 2),
                ('more', C.c_void_p), ('handles', W.HANDLE * 3)]


class ProcessInfo(C.Structure):
    _fields_ = [('process', W.HANDLE), ('thread', W.HANDLE), ('pid', W.DWORD), ('tid', W.DWORD)]


class ExceptionInfo(C.Structure):
    _fields_ = [('code', W.DWORD), ('flags', W.DWORD), ('record', C.c_void_p), ('address', C.c_void_p),
                ('count', W.DWORD), ('info', C.c_ulonglong * 15), ('first_chance', W.DWORD)]


class DebugEvent(C.Structure):
    _fields_ = [('kind', W.DWORD), ('pid', W.DWORD), ('tid', W.DWORD), ('pad', W.DWORD), ('data', C.c_ubyte * 176)]


class Address(C.Structure):
    _fields_ = [('offset', C.c_ulonglong), ('segment', W.WORD), ('mode', C.c_int)]


class Frame(C.Structure):
    _fields_ = [('pc', Address), ('back', Address), ('frame', Address), ('stack', Address), ('bstore', Address),
                ('table', C.c_void_p), ('params', C.c_ulonglong * 4), ('far', W.BOOL), ('virtual', W.BOOL),
                ('reserved', C.c_ulonglong * 3), ('help', C.c_ubyte * 512)]


class Symbol(C.Structure):
    _fields_ = [('size_of_struct', W.ULONG), ('type_index', W.ULONG), ('reserved', C.c_ulonglong * 2),
                ('index', W.ULONG), ('size', W.ULONG), ('base', C.c_ulonglong), ('flags', W.ULONG),
                ('value', C.c_ulonglong), ('address', C.c_ulonglong), ('register', W.ULONG), ('scope', W.ULONG),
                ('tag', W.ULONG), ('name_length', W.ULONG), ('longest_name', W.ULONG), ('name', C.c_char * 512)]


kernel = C.WinDLL('kernel32', use_last_error=True)
symbols = C.WinDLL('dbghelp', use_last_error=True)
psapi = C.WinDLL('psapi', use_last_error=True)

kernel.CreateProcessW.argtypes = [W.LPCWSTR, W.LPWSTR, C.c_void_p, C.c_void_p, W.BOOL, W.DWORD, C.c_void_p,
                                  W.LPCWSTR, C.c_void_p, C.c_void_p]
kernel.OpenThread.restype = W.HANDLE
kernel.GetThreadContext.argtypes = [W.HANDLE, C.c_void_p]
kernel.GetThreadDescription.argtypes = [W.HANDLE, C.POINTER(W.LPWSTR)]
kernel.TerminateProcess.argtypes = [W.HANDLE, W.UINT]
symbols.SymInitializeW.argtypes = [W.HANDLE, W.LPCWSTR, W.BOOL]
symbols.SymFunctionTableAccess64.restype = C.c_void_p
symbols.SymFunctionTableAccess64.argtypes = [W.HANDLE, C.c_ulonglong]
symbols.SymGetModuleBase64.restype = C.c_ulonglong
symbols.SymGetModuleBase64.argtypes = [W.HANDLE, C.c_ulonglong]
symbols.SymFromAddr.argtypes = [W.HANDLE, C.c_ulonglong, C.c_void_p, C.c_void_p]
symbols.StackWalk64.argtypes = [W.DWORD, W.HANDLE, W.HANDLE] + [C.c_void_p] * 6
psapi.GetMappedFileNameW.argtypes = [W.HANDLE, C.c_void_p, W.LPWSTR, W.DWORD]


def start(command):
    info, made = StartupInfo(), ProcessInfo()
    info.cb = C.sizeof(StartupInfo)
    line = C.create_unicode_buffer(subprocess.list2cmdline(command))
    if not kernel.CreateProcessW(None, line, None, None, True, DEBUG_ONLY_THIS_PROCESS, None, None,
                                 C.byref(info), C.byref(made)):
        sys.exit(f'not started: {C.WinError(C.get_last_error())}')
    return made.process


def wait_for_crash():
    """The thread and the exception of a crash, or the exit code when the program ends without one."""
    event, started = DebugEvent(), False
    while kernel.WaitForDebugEvent(C.byref(event), W.DWORD(-1)):
        answer = GO_ON
        if event.kind == PROCESS_ENDED:
            code = W.DWORD.from_buffer(event.data).value
            kernel.ContinueDebugEvent(event.pid, event.tid, GO_ON)
            return None, code
        if event.kind == EXCEPTION:
            found = ExceptionInfo.from_buffer_copy(event.data)
            if found.code in (BREAKPOINT, BREAKPOINT_32) and not started:
                started = True  # Windows itself stops every debugged program once
            elif found.code in (STOPPED_ITSELF, BREAKPOINT) or not found.first_chance:
                return event.tid, found  # the program is still stopped here, with its stack as it was
            else:
                answer = NOT_HANDLED  # its own handler comes first
        kernel.ContinueDebugEvent(event.pid, event.tid, answer)
    sys.exit(f'no more events: {C.WinError(C.get_last_error())}')


def name_of(process, address):
    base = symbols.SymGetModuleBase64(process, address)
    path = C.create_unicode_buffer(600)
    psapi.GetMappedFileNameW(process, C.c_void_p(address), path, 600)
    module = path.value.split('\\')[-1] or '?'
    symbol, past = Symbol(), C.c_ulonglong()
    symbol.size_of_struct, symbol.longest_name = 88, 500
    known = symbols.SymFromAddr(process, address, C.byref(past), C.byref(symbol))
    nearest = f'  {symbol.name.decode(errors="replace")}+0x{past.value:x}' if known else ''
    return f'{module}+0x{address - base:x}{nearest}'


def stack_of(process, thread):
    room = C.create_string_buffer(1232 + 16)
    context = (C.addressof(room) + 15) & ~15  # Windows wants it at a multiple of 16
    C.c_uint32.from_address(context + 0x30).value = CONTEXT_ALL
    if not kernel.GetThreadContext(thread, context):
        return
    register = lambda at: C.c_ulonglong.from_address(context + at).value
    frame = Frame()
    for part, at in ((frame.pc, 0xF8), (frame.frame, 0xA0), (frame.stack, 0x98)):  # Rip, Rbp, Rsp
        part.offset, part.mode = register(at), FLAT
    table = C.cast(symbols.SymFunctionTableAccess64, C.c_void_p)
    base = C.cast(symbols.SymGetModuleBase64, C.c_void_p)
    for _ in range(MOST_FRAMES):
        if not symbols.StackWalk64(MACHINE_AMD64, process, thread, C.byref(frame), context, None, table, base, None):
            return
        if not frame.pc.offset:
            return
        yield frame.pc.offset


def main(command):
    process = start(command)
    tid, found = wait_for_crash()
    if tid is None:
        print(f'\nended without a crash, exit code {found} (0x{found:x})')
        return found
    print(f'\nCRASH 0x{found.code:x}', end='')
    if found.code == BAD_ADDRESS:
        did = {0: 'read', 1: 'write', 8: 'run'}.get(found.info[0], 'use')
        print(f': it tried to {did} address 0x{found.info[1]:x}', end='')
    symbols.SymSetOptions(0x2 | 0x4 | 0x1000)  # readable names, loaded when needed, no questions
    symbols.SymInitializeW(process, None, True)
    thread = kernel.OpenThread(0x2 | 0x8 | 0x40, False, tid)  # suspend, context, query
    name = W.LPWSTR()
    kernel.GetThreadDescription(thread, C.byref(name))
    print(f', in thread {tid} {name.value or ""}')
    for address in stack_of(process, thread):
        print('   ', name_of(process, address))
    kernel.TerminateProcess(process, 1)
    return 1


if __name__ == '__main__':
    if len(sys.argv) < 2 or sys.platform != 'win32' or C.sizeof(C.c_void_p) != 8:
        sys.exit(__doc__)
    sys.stdout.reconfigure(errors='replace')
    sys.exit(main(sys.argv[1:]))
