/*!
 * pdf-export.js — 零依赖的浏览器端 PDF 1.4 手写生成器
 * ------------------------------------------------------------------
 * 用途:把若干页 JPEG(canvas.toDataURL('image/jpeg') 解码后的原始字节)
 *       打包成一个标准 PDF 文件(Uint8Array),供离线单文件白板导出。
 *
 * 约束:不依赖任何第三方库,不 import/require,不发网络请求。
 *       仅使用 Uint8Array / TextEncoder 等浏览器内置能力。
 *
 * 对外接口(挂到 window.WB_PDF):
 *   buildPDF(pages) -> Uint8Array
 *     pages: [{ jpeg: Uint8Array, widthPt: number, heightPt: number }, ...]
 *            每页一张 JPEG,铺满整页;每页尺寸可以不同。
 *   buildFromDataURLs(dataURLs, widthPt, heightPt) -> Uint8Array
 *     dataURLs: ['data:image/jpeg;base64,...', ...],所有页共用一个尺寸。
 * ------------------------------------------------------------------
 */
(function () {
  'use strict';

  /* ============================ 基础工具 ============================ */

  var _encoder = new TextEncoder();

  /** 把纯 ASCII 字符串编码成字节(绝不用于二进制数据) */
  function ascii(str) {
    return _encoder.encode(str);
  }

  /** 拼接若干 Uint8Array(二进制安全) */
  function concatBytes(chunks) {
    var total = 0;
    var i;
    for (i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Uint8Array(total);
    var off = 0;
    for (i = 0; i < chunks.length; i++) {
      out.set(chunks[i], off);
      off += chunks[i].length;
    }
    return out;
  }

  /** 把任意 Uint8Array 视图统一成"独立的、offset 为 0"的字节数组 */
  function toBytes(value, what) {
    var bytes;
    if (value instanceof Uint8Array) {
      bytes = value;
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value);
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    } else {
      throw new TypeError(what + ' 必须是 Uint8Array / ArrayBuffer');
    }
    if (bytes.length === 0) throw new RangeError(what + ' 不能为空');
    return bytes;
  }

  /** PDF 数字格式化:定点输出,避免科学计数法;要求为正数 */
  function pdfNum(value, what) {
    var n = Number(value);
    if (!isFinite(n) || n <= 0) {
      throw new RangeError(what + ' 必须是有限正数,收到:' + String(value));
    }
    var r = Math.round(n * 1000) / 1000;
    if (r <= 0) throw new RangeError(what + ' 太小,无法写成 PDF 数字:' + String(value));
    if (r === Math.floor(r)) return String(r);
    return r.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }

  /** 左补零到 10 位(xref 偏移字段) */
  function pad10(n) {
    var s = String(n);
    while (s.length < 10) s = '0' + s;
    return s;
  }

  /* ============================ JPEG 头解析 ============================ */

  /**
   * 从 JPEG 字节流里解析图像像素尺寸与分量数。
   * 逐段扫描,跳过 APPn(含 EXIF/APP1)、DQT、DHT 等非 SOF 段,
   * 因此支持 baseline(SOF0/1)、progressive(SOF2)以及带 EXIF 的 JPEG。
   * 注意:0xC4(DHT)、0xC8(JPG)、0xCC(DAC) 虽然落在 0xC0~0xCF 区间,
   *       但并不是 SOF 段,必须排除。
   */
  function parseJPEGSize(bytes) {
    if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) {
      throw new Error('不是有效的 JPEG(缺少 FFD8 头)');
    }
    var i = 2;
    var len = bytes.length;
    while (i + 1 < len) {
      /* 找下一个段标记:允许段间填充 0xFF,也容忍少量垃圾字节 */
      if (bytes[i] !== 0xFF) {
        i++;
        continue;
      }
      var marker = bytes[i + 1];
      i += 2;

      /* 无长度字段的标记 */
      if (marker === 0xFF) {
        i--; /* 连续 0xFF 填充,回退一格重新识别 */
        continue;
      }
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
        continue; /* SOI / TEM / RSTn */
      }
      if (marker === 0xD9 || marker === 0xDA) {
        break; /* EOI / SOS:SOF 只会在 SOS 之前出现 */
      }
      if (i + 1 >= len) break;
      var segLen = (bytes[i] << 8) | bytes[i + 1];
      if (segLen < 2) break; /* 长度非法,停止扫描 */

      var isSOF =
        marker >= 0xC0 && marker <= 0xCF &&
        marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC;

      if (isSOF) {
        /* SOF:FF Cx | len(2) | precision(1) | height(2) | width(2) | components(1) ... */
        if (i + 7 > len) break;
        var precision = bytes[i + 2];
        var height = (bytes[i + 3] << 8) | bytes[i + 4];
        var width = (bytes[i + 5] << 8) | bytes[i + 6];
        var components = bytes[i + 7];
        if (precision !== 8) {
          throw new Error('只支持 8 位精度 JPEG,收到 precision=' + precision);
        }
        if (!width || !height) throw new Error('JPEG SOF 中的宽高为 0,数据可能损坏');
        return { width: width, height: height, components: components, marker: marker };
      }

      i += segLen; /* 跳过该段(长度字段包含它自己占的 2 字节) */
    }
    throw new Error('JPEG 中没有找到 SOF 段,无法获取图像尺寸');
  }

  /* ============================ base64 解码 ============================ */

  var B64_TABLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  /** 纯 JS base64 -> Uint8Array(不依赖 atob,浏览器/环境通用) */
  function base64ToBytes(b64, what) {
    var s = String(b64).replace(/[\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) {
      throw new Error(what + ' 不是合法的 base64 数据');
    }
    var pad = 0;
    if (s.length >= 2 && s.charAt(s.length - 2) === '=') pad = 2;
    else if (s.length >= 1 && s.charAt(s.length - 1) === '=') pad = 1;
    var body = s.length - pad;
    var outLen = Math.floor((body * 6) / 8);
    var out = new Uint8Array(outLen);
    var acc = 0;
    var bits = 0;
    var pos = 0;
    for (var i = 0; i < body; i++) {
      var v = B64_TABLE.indexOf(s.charAt(i));
      if (v < 0) throw new Error(what + ' 含非法 base64 字符');
      acc = (acc << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        if (pos < outLen) out[pos++] = (acc >> bits) & 0xFF;
      }
    }
    return out;
  }

  /* ============================ PDF 构造 ============================ */

  /* 二进制注释行:告诉传输工具"这是二进制文件" */
  var BINARY_COMMENT = new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]);

  /**
   * 生成 PDF。
   *
   * 布局:对象号固定为
   *   1            Catalog
   *   2            Pages
   *   3 + 3k       Page       (第 k 页,k 从 0 开始)
   *   4 + 3k       Contents 流
   *   5 + 3k       Image XObject
   * 因此总对象数 = 2 + 3n,trailer 的 /Size = 2 + 3n + 1。
   */
  function buildPDF(pages) {
    if (pages == null) pages = [];
    if (!Array.isArray(pages)) {
      throw new TypeError('buildPDF(pages): pages 必须是数组');
    }

    var pageCount = pages.length;
    var objectCount = 2 + pageCount * 3;

    var chunks = [];   /* 输出字节片段 */
    var length = 0;    /* 已写入的字节数 = 下一字节的绝对偏移 */
    var offsets = new Array(objectCount + 1); /* offsets[对象号] = "N 0 obj" 的起始偏移 */

    function push(bytes) {
      chunks.push(bytes);
      length += bytes.length;
    }
    function pushAscii(text) {
      push(ascii(text));
    }
    function beginObj(objNum) {
      offsets[objNum] = length;
      pushAscii(objNum + ' 0 obj\n');
    }
    function endObj() {
      pushAscii('endobj\n');
    }
    /** 写一个带 stream 的对象(字典里必须自带 /Length) */
    function writeStreamObj(objNum, dict, data) {
      beginObj(objNum);
      pushAscii(dict);
      pushAscii('\nstream\n');
      push(data);
      pushAscii('\nendstream\n');
      endObj();
    }

    /* ---- 文件头 ---- */
    pushAscii('%PDF-1.4\n');
    push(BINARY_COMMENT);

    /* ---- 1: Catalog ---- */
    beginObj(1);
    pushAscii('<< /Type /Catalog /Pages 2 0 R >>\n');
    endObj();

    /* ---- 2: Pages(先算好 Kids) ---- */
    var kids = [];
    for (var k = 0; k < pageCount; k++) kids.push(3 + k * 3 + ' 0 R');
    beginObj(2);
    pushAscii('<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + pageCount + ' >>\n');
    endObj();

    /* ---- 每页:Page + Contents + Image ---- */
    for (var p = 0; p < pageCount; p++) {
      var page = pages[p];
      if (!page || typeof page !== 'object') {
        throw new TypeError('pages[' + p + '] 必须是对象');
      }
      var jpeg = toBytes(page.jpeg, 'pages[' + p + '].jpeg');
      var info = parseJPEGSize(jpeg);

      /* /ColorSpace /DeviceRGB 只对 3 分量 JPEG 正确(canvas 导出的 JPEG 都是) */
      if (info.components !== 3) {
        throw new Error(
          'pages[' + p + '].jpeg 是 ' + info.components + ' 分量 JPEG,本模块只支持 3 分量(RGB/YCbCr);' +
          '灰度或 CMYK JPEG 需要改用 /DeviceGray /DeviceCMYK'
        );
      }

      var wPt = pdfNum(page.widthPt, 'pages[' + p + '].widthPt');
      var hPt = pdfNum(page.heightPt, 'pages[' + p + '].heightPt');

      var pageObjNum = 3 + p * 3;
      var contentObjNum = 4 + p * 3;
      var imageObjNum = 5 + p * 3;

      /* Page 对象(先写对象号小的,保证文件里对象按号递增排列;
         PDF 允许向后引用,所以先引用 4/5 号对象没有问题) */
      beginObj(pageObjNum);
      pushAscii(
        '<< /Type /Page /Parent 2 0 R' +
        ' /MediaBox [0 0 ' + wPt + ' ' + hPt + ']' +
        ' /Resources << /XObject << /Im0 ' + imageObjNum + ' 0 R >> >>' +
        ' /Contents ' + contentObjNum + ' 0 R >>\n'
      );
      endObj();

      /* Contents 流:图像矩阵把图像铺满整页。
         注意:PDF 图像坐标原点在左下角,写 w 0 0 h 0 0 cm 即可,
         不要额外加翻转矩阵,否则上下颠倒。 */
      var contentText =
        'q\n' + wPt + ' 0 0 ' + hPt + ' 0 0 cm\n/Im0 Do\nQ\n';
      var contentBytes = ascii(contentText);
      writeStreamObj(contentObjNum, '<< /Length ' + contentBytes.length + ' >>', contentBytes);

      /* Image XObject:宽高取自 JPEG 的 SOF 段 */
      var imageDict =
        '<< /Type /XObject /Subtype /Image' +
        ' /Width ' + info.width +
        ' /Height ' + info.height +
        ' /ColorSpace /DeviceRGB' +
        ' /BitsPerComponent 8' +
        ' /Filter /DCTDecode' +
        ' /Length ' + jpeg.length + ' >>';
      writeStreamObj(imageObjNum, imageDict, jpeg);
    }

    /* ---- 交叉引用表 ---- */
    var xrefOffset = length;
    pushAscii('xref\n');
    pushAscii('0 ' + (objectCount + 1) + '\n');
    /* 0 号是自由链表头,固定 65535 代 */
    pushAscii('0000000000 65535 f \n');
    for (var n = 1; n <= objectCount; n++) {
      /* 每条 20 字节:"%010d %05d n \n" */
      pushAscii(pad10(offsets[n]) + ' 00000 n \n');
    }

    /* ---- trailer + startxref + EOF ---- */
    pushAscii('trailer\n');
    pushAscii('<< /Size ' + (objectCount + 1) + ' /Root 1 0 R >>\n');
    pushAscii('startxref\n');
    pushAscii(String(xrefOffset) + '\n');
    pushAscii('%%EOF\n');

    return concatBytes(chunks);
  }

  /** dataURL -> 原始字节 */
  function dataURLToBytes(url, index) {
    if (typeof url !== 'string') {
      throw new TypeError('dataURLs[' + index + '] 必须是字符串');
    }
    var comma = url.indexOf(',');
    if (comma < 0) throw new Error('dataURLs[' + index + '] 不是合法的 data URL');
    var meta = url.slice(0, comma).toLowerCase();
    if (meta.indexOf(';base64') < 0) {
      throw new Error('dataURLs[' + index + '] 不是 base64 编码的 data URL');
    }
    if (meta.indexOf('image/jpeg') < 0 && meta.indexOf('image/jpg') < 0) {
      throw new Error('dataURLs[' + index + '] 不是 JPEG(data:image/jpeg)');
    }
    return base64ToBytes(url.slice(comma + 1), 'dataURLs[' + index + ']');
  }

  /** 便捷包装:一组 JPEG dataURL + 统一页面尺寸 -> PDF 字节 */
  function buildFromDataURLs(dataURLs, widthPt, heightPt) {
    if (!Array.isArray(dataURLs)) {
      throw new TypeError('buildFromDataURLs(dataURLs): dataURLs 必须是数组');
    }
    var pages = [];
    for (var i = 0; i < dataURLs.length; i++) {
      pages.push({
        jpeg: dataURLToBytes(dataURLs[i], i),
        widthPt: widthPt,
        heightPt: heightPt
      });
    }
    return buildPDF(pages);
  }

  /* ============================ 导出 ============================ */

  window.WB_PDF = {
    build: buildPDF,
    buildFromDataURLs: buildFromDataURLs
  };
})();
