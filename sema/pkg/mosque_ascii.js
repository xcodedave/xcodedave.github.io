/**
 * Browser-facing wrapper around `scene::Scene`.
 */
export class Engine {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        EngineFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_engine_free(ptr, 0);
    }
    /**
     * Changes the vertical field of view by `delta` degrees (Shift +/- on the page) and returns the new value.
     * @param {number} delta
     * @returns {number}
     */
    adjust_fov(delta) {
        const ret = wasm.engine_adjust_fov(this.__wbg_ptr, delta);
        return ret;
    }
    /**
     * A click (pointer pressed and released without dragging) on screen cell (`col`, `row`); returns how many
     * perched birds it startled.
     * @param {number} col
     * @param {number} row
     * @returns {number}
     */
    click(col, row) {
        const ret = wasm.engine_click(this.__wbg_ptr, col, row);
        return ret >>> 0;
    }
    /**
     * The vertical field of view in degrees (unrounded; the page's pinch works from it).
     * @returns {number}
     */
    fov_deg() {
        const ret = wasm.engine_fov_deg(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {string} key
     */
    key_down(key) {
        const ptr0 = passStringToWasm0(key, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.engine_key_down(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * @param {string} key
     */
    key_up(key) {
        const ptr0 = passStringToWasm0(key, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.engine_key_up(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * @param {number} width
     * @param {number} height
     */
    constructor(width, height) {
        const ret = wasm.engine_new(width, height);
        this.__wbg_ptr = ret;
        EngineFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Pointer (mouse or one finger) pressed at window pixel (x, y): pauses the orbit and starts a drag.
     * @param {number} x
     * @param {number} y
     */
    pointer_down(x, y) {
        wasm.engine_pointer_down(this.__wbg_ptr, x, y);
    }
    /**
     * Pointer moved to (x, y) in a window `height_px` pixels tall.
     * @param {number} x
     * @param {number} y
     * @param {number} height_px
     */
    pointer_move(x, y, height_px) {
        wasm.engine_pointer_move(this.__wbg_ptr, x, y, height_px);
    }
    /**
     * Pointer released: the view coasts with the drag's momentum, then eases back and the orbit resumes.
     */
    pointer_up() {
        wasm.engine_pointer_up(this.__wbg_ptr);
    }
    /**
     * The widest a quote's text block can be (columns), so the page can tell whether it reaches the button.
     * @returns {number}
     */
    quote_max_width() {
        const ret = wasm.engine_quote_max_width(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {number} width
     * @param {number} height
     */
    resize(width, height) {
        wasm.engine_resize(this.__wbg_ptr, width, height);
    }
    /**
     * Wheel (`lines`) or trackpad (`pixels`) scroll; positive moves in.
     * @param {number} lines
     * @param {number} pixels
     */
    scroll(lines, pixels) {
        wasm.engine_scroll(this.__wbg_ptr, lines, pixels);
    }
    /**
     * The character cell's height / width as measured by the page (Courier New: about 1/0.6).
     * @param {number} a
     */
    set_cell_aspect(a) {
        wasm.engine_set_cell_aspect(this.__wbg_ptr, a);
    }
    /**
     * @param {number} degrees
     */
    set_fov(degrees) {
        wasm.engine_set_fov(this.__wbg_ptr, degrees);
    }
    /**
     * Chooses the quote language from the browser's language tag: Turkish quotes for "tr"/"tr-*", English
     * otherwise (user, 2026-12-14). Call before `set_seed`.
     * @param {string} lang
     */
    set_language(lang) {
        const ptr0 = passStringToWasm0(lang, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.engine_set_language(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * Shows `text` in the quotes' place and style (e.g. the page's "Begin?"); an empty string clears it.
     * @param {string} text
     */
    set_prompt(text) {
        const ptr0 = passStringToWasm0(text, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.engine_set_prompt(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * First row of the quote block (and the "Begin?" prompt); the page lowers it to clear its theme button.
     * @param {number} row
     */
    set_quote_top(row) {
        wasm.engine_set_quote_top(this.__wbg_ptr, row);
    }
    /**
     * Seeds the quote shuffle (the page passes a random number so each visit has its own order).
     * @param {number} seed
     */
    set_seed(seed) {
        wasm.engine_set_seed(this.__wbg_ptr, seed);
    }
    /**
     * Phone tilt since tilt was switched on, in radians: `forward` = top of the screen tipped down (away from the
     * viewer), `right` = right edge dropped. Raises / swings the camera on top of the orbit (crate::camera).
     * Pass (0, 0) to switch it off; the view eases back.
     * @param {number} forward
     * @param {number} right
     */
    set_tilt(forward, right) {
        wasm.engine_set_tilt(this.__wbg_ptr, forward, right);
    }
    /**
     * Advances `dt` seconds and returns the frame as newline-separated rows.
     * @param {number} dt
     * @returns {string}
     */
    update(dt) {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.engine_update(this.__wbg_ptr, dt);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
}
if (Symbol.dispose) Engine.prototype[Symbol.dispose] = Engine.prototype.free;

/**
 * @returns {string}
 */
export function build_id() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.build_id();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbg_audioLoad_f3315c3dc1493dd8: function(arg0, arg1, arg2, arg3) {
            audioLoad(getStringFromWasm0(arg0, arg1), getStringFromWasm0(arg2, arg3));
        },
        __wbg_audioPlay_8c170c36642db6e8: function(arg0, arg1, arg2, arg3, arg4, arg5) {
            audioPlay(getStringFromWasm0(arg0, arg1), arg2, arg3, arg4, arg5);
        },
        __wbg_audioSetVolume_b329a4a39722c336: function(arg0, arg1, arg2, arg3) {
            audioSetVolume(getStringFromWasm0(arg0, arg1), arg2, arg3);
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./mosque_ascii_bg.js": import0,
    };
}

const EngineFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_engine_free(ptr, 1));

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('mosque_ascii_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
