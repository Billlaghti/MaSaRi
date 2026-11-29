//---------------------------------------------------------------------
// QR Code Generator for JavaScript (Kazuhiko Arase, MIT License)
// Vendored locally for MaSaRi so QR generation runs 100% on-device.
//---------------------------------------------------------------------

const qrcode = (function () {
  const qrcodeFactory = function (typeNumber, errorCorrectionLevel) {
    const PAD0 = 0xec;
    const PAD1 = 0x11;

    const _typeNumber = typeNumber;
    const _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
    let _modules = null;
    let _moduleCount = 0;
    let _dataCache = null;
    const _dataList = [];

    const _this = {};

    const setupPositionProbePattern = function (row, col) {
      for (let r = -1; r <= 7; r += 1) {
        if (row + r <= -1 || _moduleCount <= row + r) continue;
        for (let c = -1; c <= 7; c += 1) {
          if (col + c <= -1 || _moduleCount <= col + c) continue;
          if (
            (0 <= r && r <= 6 && (c === 0 || c === 6)) ||
            (0 <= c && c <= 6 && (r === 0 || r === 6)) ||
            (2 <= r && r <= 4 && 2 <= c && c <= 4)
          ) {
            _modules[row + r][col + c] = true;
          } else {
            _modules[row + r][col + c] = false;
          }
        }
      }
    };

    const setupTimingPattern = function () {
      for (let r = 8; r < _moduleCount - 8; r += 1) {
        if (_modules[r][6] != null) continue;
        _modules[r][6] = r % 2 === 0;
      }
      for (let c = 8; c < _moduleCount - 8; c += 1) {
        if (_modules[6][c] != null) continue;
        _modules[6][c] = c % 2 === 0;
      }
    };

    const setupPositionAdjustPattern = function () {
      const pos = QRUtil.getPatternPosition(_typeNumber);
      for (let i = 0; i < pos.length; i += 1) {
        for (let j = 0; j < pos.length; j += 1) {
          const row = pos[i];
          const col = pos[j];
          if (_modules[row][col] != null) continue;
          for (let r = -2; r <= 2; r += 1) {
            for (let c = -2; c <= 2; c += 1) {
              _modules[row + r][col + c] =
                r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0);
            }
          }
        }
      }
    };

    const setupTypeNumber = function (test) {
      const bits = QRUtil.getBCHTypeNumber(_typeNumber);
      for (let i = 0; i < 18; i += 1) {
        const mod = !test && ((bits >> i) & 1) === 1;
        _modules[Math.floor(i / 3)][(i % 3) + _moduleCount - 8 - 3] = mod;
      }
      for (let i = 0; i < 18; i += 1) {
        const mod = !test && ((bits >> i) & 1) === 1;
        _modules[(i % 3) + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
      }
    };

    const setupTypeInfo = function (test, maskPattern) {
      const data = (_errorCorrectionLevel << 3) | maskPattern;
      const bits = QRUtil.getBCHTypeInfo(data);
      for (let i = 0; i < 15; i += 1) {
        const mod = !test && ((bits >> i) & 1) === 1;
        if (i < 6) _modules[i][8] = mod;
        else if (i < 8) _modules[i + 1][8] = mod;
        else _modules[_moduleCount - 15 + i][8] = mod;
      }
      for (let i = 0; i < 15; i += 1) {
        const mod = !test && ((bits >> i) & 1) === 1;
        if (i < 8) _modules[8][_moduleCount - i - 1] = mod;
        else if (i < 9) _modules[8][15 - i - 1 + 1] = mod;
        else _modules[8][15 - i - 1] = mod;
      }
      _modules[_moduleCount - 8][8] = !test;
    };

    const createBytes = function (buffer, rsBlocks) {
      let offset = 0;
      let maxDcCount = 0;
      let maxEcCount = 0;
      const dcdata = new Array(rsBlocks.length);
      const ecdata = new Array(rsBlocks.length);

      for (let r = 0; r < rsBlocks.length; r += 1) {
        const dcCount = rsBlocks[r].dataCount;
        const ecCount = rsBlocks[r].totalCount - dcCount;
        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);
        dcdata[r] = new Array(dcCount);
        for (let i = 0; i < dcdata[r].length; i += 1) {
          dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
        }
        offset += dcCount;
        const rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
        const rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);
        const modPoly = rawPoly.mod(rsPoly);
        ecdata[r] = new Array(rsPoly.getLength() - 1);
        for (let i = 0; i < ecdata[r].length; i += 1) {
          const modIndex = i + modPoly.getLength() - ecdata[r].length;
          ecdata[r][i] = modIndex >= 0 ? modPoly.getAt(modIndex) : 0;
        }
      }

      let totalCodeCount = 0;
      for (let i = 0; i < rsBlocks.length; i += 1) {
        totalCodeCount += rsBlocks[i].totalCount;
      }

      const data = new Array(totalCodeCount);
      let index = 0;
      for (let i = 0; i < maxDcCount; i += 1) {
        for (let r = 0; r < rsBlocks.length; r += 1) {
          if (i < dcdata[r].length) {
            data[index] = dcdata[r][i];
            index += 1;
          }
        }
      }
      for (let i = 0; i < maxEcCount; i += 1) {
        for (let r = 0; r < rsBlocks.length; r += 1) {
          if (i < ecdata[r].length) {
            data[index] = ecdata[r][i];
            index += 1;
          }
        }
      }
      return data;
    };

    const createData = function (tNum, ecLevel, dataList) {
      const rsBlocks = QRRSBlock.getRSBlocks(tNum, ecLevel);
      const buffer = qrBitBuffer();
      for (let i = 0; i < dataList.length; i += 1) {
        const data = dataList[i];
        buffer.put(data.getMode(), 4);
        buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), tNum));
        data.write(buffer);
      }
      let totalDataCount = 0;
      for (let i = 0; i < rsBlocks.length; i += 1) {
        totalDataCount += rsBlocks[i].dataCount;
      }
      if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw new Error(`code length overflow. (${buffer.getLengthInBits()}>${totalDataCount * 8})`);
      }
      if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
        buffer.put(0, 4);
      }
      while (buffer.getLengthInBits() % 8 !== 0) {
        buffer.putBit(false);
      }
      while (true) {
        if (buffer.getLengthInBits() >= totalDataCount * 8) break;
        buffer.put(PAD0, 8);
        if (buffer.getLengthInBits() >= totalDataCount * 8) break;
        buffer.put(PAD1, 8);
      }
      return createBytes(buffer, rsBlocks);
    };

    const mapData = function (data, maskPattern) {
      let inc = -1;
      let row = _moduleCount - 1;
      let bitIndex = 7;
      let byteIndex = 0;
      const maskFunc = QRUtil.getMaskFunction(maskPattern);

      for (let col = _moduleCount - 1; col > 0; col -= 2) {
        if (col === 6) col -= 1;
        while (true) {
          for (let c = 0; c < 2; c += 1) {
            if (_modules[row][col - c] == null) {
              let dark = false;
              if (byteIndex < data.length) {
                dark = ((data[byteIndex] >>> bitIndex) & 1) === 1;
              }
              if (maskFunc(row, col - c)) dark = !dark;
              _modules[row][col - c] = dark;
              bitIndex -= 1;
              if (bitIndex === -1) {
                byteIndex += 1;
                bitIndex = 7;
              }
            }
          }
          row += inc;
          if (row < 0 || _moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    };

    const makeImpl = function (test, maskPattern) {
      _moduleCount = _typeNumber * 4 + 17;
      _modules = new Array(_moduleCount);
      for (let row = 0; row < _moduleCount; row += 1) {
        _modules[row] = new Array(_moduleCount).fill(null);
      }
      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(_moduleCount - 7, 0);
      setupPositionProbePattern(0, _moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);
      if (_typeNumber >= 7) setupTypeNumber(test);
      if (_dataCache == null) {
        _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
      }
      mapData(_dataCache, maskPattern);
    };

    const getBestMaskPattern = function () {
      let minLostPoint = 0;
      let pattern = 0;
      for (let i = 0; i < 8; i += 1) {
        makeImpl(true, i);
        const lostPoint = QRUtil.getLostPoint(_this);
        if (i === 0 || minLostPoint > lostPoint) {
          minLostPoint = lostPoint;
          pattern = i;
        }
      }
      return pattern;
    };

    _this.addData = function (data) {
      _dataList.push(qr8BitByte(data));
      _dataCache = null;
    };
    _this.isDark = function (row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw new Error(`${row},${col}`);
      }
      return _modules[row][col];
    };
    _this.getModuleCount = function () {
      return _moduleCount;
    };
    _this.make = function () {
      makeImpl(false, getBestMaskPattern());
    };
    _this.renderToCanvas = function (canvas, cellSize = 4, margin, darkColor = '#000000', lightColor = '#ffffff') {
      const m = typeof margin === 'undefined' ? cellSize * 4 : margin;
      const count = _this.getModuleCount();
      const size = count * cellSize + m * 2;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = lightColor;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = darkColor;
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (_this.isDark(r, c)) {
            ctx.fillRect(c * cellSize + m, r * cellSize + m, cellSize, cellSize);
          }
        }
      }
      return canvas;
    };
    return _this;
  };

  qrcodeFactory.stringToBytes = function (s) {
    const bytes = [];
    for (let i = 0; i < s.length; i += 1) {
      bytes.push(s.charCodeAt(i) & 0xff);
    }
    return bytes;
  };

  const QRMode = { MODE_NUMBER: 1 << 0, MODE_ALPHA_NUM: 1 << 1, MODE_8BIT_BYTE: 1 << 2, MODE_KANJI: 1 << 3 };
  const QRErrorCorrectionLevel = { L: 1, M: 0, Q: 3, H: 2 };
  const QRMaskPattern = {
    PATTERN000: 0, PATTERN001: 1, PATTERN010: 2, PATTERN011: 3,
    PATTERN100: 4, PATTERN101: 5, PATTERN110: 6, PATTERN111: 7,
  };

  const QRUtil = (function () {
    const PATTERN_POSITION_TABLE = [
      [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
      [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78],
      [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90], [6, 28, 50, 72, 94], [6, 26, 50, 74, 98],
      [6, 30, 54, 78, 102], [6, 28, 54, 80, 106], [6, 32, 58, 84, 110], [6, 30, 58, 86, 114],
      [6, 34, 62, 90, 118], [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130],
      [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142],
      [6, 34, 62, 90, 118, 146], [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154],
      [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162], [6, 26, 54, 82, 110, 138, 166],
      [6, 30, 58, 86, 114, 142, 170],
    ];
    const G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | 1;
    const G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | 1;
    const G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

    const getBCHDigit = (data) => {
      let digit = 0;
      while (data !== 0) { digit += 1; data >>>= 1; }
      return digit;
    };

    return {
      getBCHTypeInfo(data) {
        let d = data << 10;
        while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
          d ^= G15 << (getBCHDigit(d) - getBCHDigit(G15));
        }
        return ((data << 10) | d) ^ G15_MASK;
      },
      getBCHTypeNumber(data) {
        let d = data << 12;
        while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
          d ^= G18 << (getBCHDigit(d) - getBCHDigit(G18));
        }
        return (data << 12) | d;
      },
      getPatternPosition(tNum) {
        return PATTERN_POSITION_TABLE[tNum - 1];
      },
      getMaskFunction(maskPattern) {
        switch (maskPattern) {
          case QRMaskPattern.PATTERN000: return (i, j) => (i + j) % 2 === 0;
          case QRMaskPattern.PATTERN001: return (i) => i % 2 === 0;
          case QRMaskPattern.PATTERN010: return (_, j) => j % 3 === 0;
          case QRMaskPattern.PATTERN011: return (i, j) => (i + j) % 3 === 0;
          case QRMaskPattern.PATTERN100: return (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
          case QRMaskPattern.PATTERN101: return (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0;
          case QRMaskPattern.PATTERN110: return (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
          case QRMaskPattern.PATTERN111: return (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0;
          default: throw new Error(`bad maskPattern:${maskPattern}`);
        }
      },
      getErrorCorrectPolynomial(errorCorrectLength) {
        let a = qrPolynomial([1], 0);
        for (let i = 0; i < errorCorrectLength; i += 1) {
          a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0));
        }
        return a;
      },
      getLengthInBits(mode, type) {
        if (1 <= type && type < 10) {
          if (mode === QRMode.MODE_NUMBER) return 10;
          if (mode === QRMode.MODE_ALPHA_NUM) return 9;
          if (mode === QRMode.MODE_8BIT_BYTE || mode === QRMode.MODE_KANJI) return 8;
        } else if (type < 27) {
          if (mode === QRMode.MODE_NUMBER) return 12;
          if (mode === QRMode.MODE_ALPHA_NUM) return 11;
          if (mode === QRMode.MODE_8BIT_BYTE) return 16;
          if (mode === QRMode.MODE_KANJI) return 10;
        } else if (type < 41) {
          if (mode === QRMode.MODE_NUMBER) return 14;
          if (mode === QRMode.MODE_ALPHA_NUM) return 13;
          if (mode === QRMode.MODE_8BIT_BYTE) return 16;
          if (mode === QRMode.MODE_KANJI) return 12;
        }
        throw new Error(`mode/type:${mode}/${type}`);
      },
      getLostPoint(qr) {
        const moduleCount = qr.getModuleCount();
        let lostPoint = 0;
        for (let row = 0; row < moduleCount; row += 1) {
          for (let col = 0; col < moduleCount; col += 1) {
            let sameCount = 0;
            const dark = qr.isDark(row, col);
            for (let r = -1; r <= 1; r += 1) {
              if (row + r < 0 || moduleCount <= row + r) continue;
              for (let c = -1; c <= 1; c += 1) {
                if (col + c < 0 || moduleCount <= col + c || (r === 0 && c === 0)) continue;
                if (dark === qr.isDark(row + r, col + c)) sameCount += 1;
              }
            }
            if (sameCount > 5) lostPoint += 3 + sameCount - 5;
          }
        }
        for (let row = 0; row < moduleCount - 1; row += 1) {
          for (let col = 0; col < moduleCount - 1; col += 1) {
            let count = 0;
            if (qr.isDark(row, col)) count += 1;
            if (qr.isDark(row + 1, col)) count += 1;
            if (qr.isDark(row, col + 1)) count += 1;
            if (qr.isDark(row + 1, col + 1)) count += 1;
            if (count === 0 || count === 4) lostPoint += 3;
          }
        }
        for (let row = 0; row < moduleCount; row += 1) {
          for (let col = 0; col < moduleCount - 6; col += 1) {
            if (qr.isDark(row, col) && !qr.isDark(row, col + 1) && qr.isDark(row, col + 2) && qr.isDark(row, col + 3) && qr.isDark(row, col + 4) && !qr.isDark(row, col + 5) && qr.isDark(row, col + 6)) lostPoint += 40;
          }
        }
        for (let col = 0; col < moduleCount; col += 1) {
          for (let row = 0; row < moduleCount - 6; row += 1) {
            if (qr.isDark(row, col) && !qr.isDark(row + 1, col) && qr.isDark(row + 2, col) && qr.isDark(row + 3, col) && qr.isDark(row + 4, col) && !qr.isDark(row + 5, col) && qr.isDark(row + 6, col)) lostPoint += 40;
          }
        }
        let darkCount = 0;
        for (let col = 0; col < moduleCount; col += 1) {
          for (let row = 0; row < moduleCount; row += 1) {
            if (qr.isDark(row, col)) darkCount += 1;
          }
        }
        lostPoint += (Math.abs((100 * darkCount) / moduleCount / moduleCount - 50) / 5) * 10;
        return lostPoint;
      },
    };
  })();

  const QRMath = (function () {
    const EXP_TABLE = new Array(256);
    const LOG_TABLE = new Array(256);
    for (let i = 0; i < 8; i += 1) EXP_TABLE[i] = 1 << i;
    for (let i = 8; i < 256; i += 1) EXP_TABLE[i] = EXP_TABLE[i - 4] ^ EXP_TABLE[i - 5] ^ EXP_TABLE[i - 6] ^ EXP_TABLE[i - 8];
    for (let i = 0; i < 255; i += 1) LOG_TABLE[EXP_TABLE[i]] = i;
    return {
      glog(n) {
        if (n < 1) throw new Error(`glog(${n})`);
        return LOG_TABLE[n];
      },
      gexp(n) {
        let v = n;
        while (v < 0) v += 255;
        while (v >= 256) v -= 255;
        return EXP_TABLE[v];
      },
    };
  })();

  function qrPolynomial(num, shift) {
    let offset = 0;
    while (offset < num.length && num[offset] === 0) offset += 1;
    const _num = new Array(num.length - offset + shift);
    for (let i = 0; i < num.length - offset; i += 1) _num[i] = num[i + offset];
    const _this = {
      getAt: (i) => _num[i],
      getLength: () => _num.length,
      multiply(e) {
        const res = new Array(_this.getLength() + e.getLength() - 1).fill(0);
        for (let i = 0; i < _this.getLength(); i += 1) {
          for (let j = 0; j < e.getLength(); j += 1) {
            res[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i)) + QRMath.glog(e.getAt(j)));
          }
        }
        return qrPolynomial(res, 0);
      },
      mod(e) {
        if (_this.getLength() - e.getLength() < 0) return _this;
        const ratio = QRMath.glog(_this.getAt(0)) - QRMath.glog(e.getAt(0));
        const res = _num.slice();
        for (let i = 0; i < e.getLength(); i += 1) {
          res[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i)) + ratio);
        }
        return qrPolynomial(res, 0).mod(e);
      },
    };
    return _this;
  }

  const QRRSBlock = (function () {
    const RS_BLOCK_TABLE = [
      [1, 26, 19], [1, 26, 16], [1, 26, 13], [1, 26, 9],
      [1, 44, 34], [1, 44, 28], [1, 44, 22], [1, 44, 16],
      [1, 70, 55], [1, 70, 44], [2, 35, 17], [2, 35, 13],
      [1, 100, 80], [2, 50, 32], [2, 50, 24], [4, 25, 9],
      [1, 134, 108], [2, 67, 43], [2, 33, 15, 2, 34, 16], [2, 33, 11, 2, 34, 12],
      [2, 86, 68], [4, 43, 27], [4, 43, 19], [4, 43, 15],
      [2, 98, 78], [4, 49, 31], [2, 32, 14, 4, 33, 15], [4, 39, 13, 1, 40, 14],
      [2, 121, 97], [2, 60, 38, 2, 61, 39], [4, 40, 18, 2, 41, 19], [4, 40, 14, 2, 41, 15],
      [2, 146, 116], [3, 58, 36, 2, 59, 37], [4, 36, 16, 4, 37, 17], [4, 36, 12, 4, 37, 13],
      [2, 86, 68, 2, 87, 69], [4, 69, 43, 1, 70, 44], [6, 43, 19, 2, 44, 20], [6, 43, 15, 2, 44, 16],
    ];
    return {
      getRSBlocks(tNum, ecLevel) {
        const offset = ecLevel === 1 ? 0 : ecLevel === 0 ? 1 : ecLevel === 3 ? 2 : 3;
        const rsBlock = RS_BLOCK_TABLE[(tNum - 1) * 4 + offset];
        if (!rsBlock) throw new Error(`bad rs block @ ${tNum}/${ecLevel}`);
        const list = [];
        for (let i = 0; i < rsBlock.length / 3; i += 1) {
          const count = rsBlock[i * 3];
          const totalCount = rsBlock[i * 3 + 1];
          const dataCount = rsBlock[i * 3 + 2];
          for (let j = 0; j < count; j += 1) list.push({ totalCount, dataCount });
        }
        return list;
      },
    };
  })();

  const qrBitBuffer = function () {
    const _buffer = [];
    let _length = 0;
    return {
      getBuffer: () => _buffer,
      getLengthInBits: () => _length,
      put(num, length) {
        for (let i = 0; i < length; i += 1) {
          this.putBit(((num >>> (length - i - 1)) & 1) === 1);
        }
      },
      putBit(bit) {
        const bufIndex = Math.floor(_length / 8);
        if (_buffer.length <= bufIndex) _buffer.push(0);
        if (bit) _buffer[bufIndex] |= 0x80 >>> (_length % 8);
        _length += 1;
      },
    };
  };

  const qr8BitByte = function (data) {
    const _bytes = qrcodeFactory.stringToBytes(data);
    return {
      getMode: () => QRMode.MODE_8BIT_BYTE,
      getLength: () => _bytes.length,
      write(buffer) {
        for (let i = 0; i < _bytes.length; i += 1) buffer.put(_bytes[i], 8);
      },
    };
  };

  return qrcodeFactory;
})();

export default qrcode;
export { qrcode };
