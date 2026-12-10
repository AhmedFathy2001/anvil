/**
 * The client's software triangle rasteriser as it fills item sprites: flat, Gouraud (HSL palette index
 * interpolated in 8-bit fixed point along 14-bit fixed-point edges) and affine-textured triangles, with
 * the client's integer maths (truncating division, 32-bit wraparound), clipping and alpha blending, so
 * icons come out pixel for pixel as the client draws them. Mechanical port, kept close to the source so
 * it can be checked line by line against it.
 *
 * Adapted from RuneLite's cache item renderer (net.runelite.cache.item.Graphics3D),
 * BSD-2-Clause, Copyright (c) 2018, Adam <Adam@sigterm.info>. Licence text in THIRD_PARTY_NOTICES.md.
 */

export class IconRaster {
  rasterClipEnable = false;
  field1909 = false;
  lowMem = false;
  rasterGouraudLowRes = false;
  rasterAlpha = 0;
  Rasterizer3D_zoom = 512;
  centerX: number;
  centerY: number;
  rasterClipX: number;
  Rasterizer3D_clipHeight: number;
  rasterClipY: Int32Array;
  graphicsPixelsWidth: number;

  constructor(
    public graphicsPixels: Int32Array,
    width: number,
    height: number,
    public colorPalette: Int32Array,
    public textureProvider: {
      /** 128x128 texels (0 = see-through) at the palette's brightness, or null when not loaded. */
      load(id: number): Int32Array | null;
      /** The texture's average colour as HSL (drawn Gouraud when its texels are missing). */
      getAverageTextureRGB(id: number): number;
      /** Whether the texture is the 64px low-detail size (never, here). */
      vmethod3066(id: number): boolean;
      /** Whether every texel is drawn (an opaque texture). */
      vmethod3057(id: number): boolean;
    },
    centerX: number,
    centerY: number,
  ) {
    this.graphicsPixelsWidth = width;
    this.rasterClipX = width;
    this.Rasterizer3D_clipHeight = height;
    this.rasterClipY = new Int32Array(height);
    for (let i = 0; i < height; i++) this.rasterClipY[i] = i * width;
    this.centerX = centerX;
    this.centerY = centerY;
  }

  rasterGouraud(
    var0: number,
    var1: number,
    var2: number,
    var3: number,
    var4: number,
    var5: number,
    var6: number,
    var7: number,
    var8: number,
  ): void {
    const var9 = var4 - var3;
    const var10 = var1 - var0;
    const var11 = var5 - var3;
    const var12 = var2 - var0;
    const var13 = var7 - var6;
    const var14 = var8 - var6;
    let var15 = 0;
    if (var2 != var1) {
      var15 = (((var5 - var4) << 14) / (var2 - var1)) | 0;
    } else {
      var15 = 0;
    }

    let var16 = 0;
    if (var0 != var1) {
      var16 = ((var9 << 14) / var10) | 0;
    } else {
      var16 = 0;
    }

    let var17 = 0;
    if (var0 != var2) {
      var17 = ((var11 << 14) / var12) | 0;
    } else {
      var17 = 0;
    }

    const var18 = (var9 * var12 - var11 * var10) | 0;
    if (var18 != 0) {
      const var19 = (((var13 * var12 - var14 * var10) << 8) / var18) | 0;
      const var20 = (((var14 * var9 - var13 * var11) << 8) / var18) | 0;
      if (var0 <= var1 && var0 <= var2) {
        if (var0 < this.Rasterizer3D_clipHeight) {
          if (var1 > this.Rasterizer3D_clipHeight) {
            var1 = this.Rasterizer3D_clipHeight;
          }

          if (var2 > this.Rasterizer3D_clipHeight) {
            var2 = this.Rasterizer3D_clipHeight;
          }

          var6 = var19 + ((var6 << 8) - var3 * var19);
          if (var1 < var2) {
            var5 = var3 <<= 14;
            if (var0 < 0) {
              var5 = (var5 - var0 * var17) | 0;
              var3 = (var3 - var0 * var16) | 0;
              var6 = (var6 - var0 * var20) | 0;
              var0 = 0;
            }

            var4 <<= 14;
            if (var1 < 0) {
              var4 = (var4 - var15 * var1) | 0;
              var1 = 0;
            }

            if (
              (var0 != var1 && var17 < var16) ||
              (var0 == var1 && var17 > var15)
            ) {
              var2 = (var2 - var1) | 0;
              var1 = (var1 - var0) | 0;
              var0 = this.rasterClipY[var0];

              while (true) {
                --var1;
                if (var1 < 0) {
                  while (true) {
                    --var2;
                    if (var2 < 0) {
                      return;
                    }

                    this.method2778(
                      this.graphicsPixels,
                      var0,
                      0,
                      0,
                      var5 >> 14,
                      var4 >> 14,
                      var6,
                      var19,
                    );
                    var5 = (var5 + var17) | 0;
                    var4 = (var4 + var15) | 0;
                    var6 = (var6 + var20) | 0;
                    var0 = (var0 + this.graphicsPixelsWidth) | 0;
                  }
                }

                this.method2778(
                  this.graphicsPixels,
                  var0,
                  0,
                  0,
                  var5 >> 14,
                  var3 >> 14,
                  var6,
                  var19,
                );
                var5 = (var5 + var17) | 0;
                var3 = (var3 + var16) | 0;
                var6 = (var6 + var20) | 0;
                var0 = (var0 + this.graphicsPixelsWidth) | 0;
              }
            } else {
              var2 = (var2 - var1) | 0;
              var1 = (var1 - var0) | 0;
              var0 = this.rasterClipY[var0];

              while (true) {
                --var1;
                if (var1 < 0) {
                  while (true) {
                    --var2;
                    if (var2 < 0) {
                      return;
                    }

                    this.method2778(
                      this.graphicsPixels,
                      var0,
                      0,
                      0,
                      var4 >> 14,
                      var5 >> 14,
                      var6,
                      var19,
                    );
                    var5 = (var5 + var17) | 0;
                    var4 = (var4 + var15) | 0;
                    var6 = (var6 + var20) | 0;
                    var0 = (var0 + this.graphicsPixelsWidth) | 0;
                  }
                }

                this.method2778(
                  this.graphicsPixels,
                  var0,
                  0,
                  0,
                  var3 >> 14,
                  var5 >> 14,
                  var6,
                  var19,
                );
                var5 = (var5 + var17) | 0;
                var3 = (var3 + var16) | 0;
                var6 = (var6 + var20) | 0;
                var0 = (var0 + this.graphicsPixelsWidth) | 0;
              }
            }
          } else {
            var4 = var3 <<= 14;
            if (var0 < 0) {
              var4 = (var4 - var0 * var17) | 0;
              var3 = (var3 - var0 * var16) | 0;
              var6 = (var6 - var0 * var20) | 0;
              var0 = 0;
            }

            var5 <<= 14;
            if (var2 < 0) {
              var5 = (var5 - var15 * var2) | 0;
              var2 = 0;
            }

            if (
              (var0 != var2 && var17 < var16) ||
              (var0 == var2 && var15 > var16)
            ) {
              var1 = (var1 - var2) | 0;
              var2 = (var2 - var0) | 0;
              var0 = this.rasterClipY[var0];

              while (true) {
                --var2;
                if (var2 < 0) {
                  while (true) {
                    --var1;
                    if (var1 < 0) {
                      return;
                    }

                    this.method2778(
                      this.graphicsPixels,
                      var0,
                      0,
                      0,
                      var5 >> 14,
                      var3 >> 14,
                      var6,
                      var19,
                    );
                    var5 = (var5 + var15) | 0;
                    var3 = (var3 + var16) | 0;
                    var6 = (var6 + var20) | 0;
                    var0 = (var0 + this.graphicsPixelsWidth) | 0;
                  }
                }

                this.method2778(
                  this.graphicsPixels,
                  var0,
                  0,
                  0,
                  var4 >> 14,
                  var3 >> 14,
                  var6,
                  var19,
                );
                var4 = (var4 + var17) | 0;
                var3 = (var3 + var16) | 0;
                var6 = (var6 + var20) | 0;
                var0 = (var0 + this.graphicsPixelsWidth) | 0;
              }
            } else {
              var1 = (var1 - var2) | 0;
              var2 = (var2 - var0) | 0;
              var0 = this.rasterClipY[var0];

              while (true) {
                --var2;
                if (var2 < 0) {
                  while (true) {
                    --var1;
                    if (var1 < 0) {
                      return;
                    }

                    this.method2778(
                      this.graphicsPixels,
                      var0,
                      0,
                      0,
                      var3 >> 14,
                      var5 >> 14,
                      var6,
                      var19,
                    );
                    var5 = (var5 + var15) | 0;
                    var3 = (var3 + var16) | 0;
                    var6 = (var6 + var20) | 0;
                    var0 = (var0 + this.graphicsPixelsWidth) | 0;
                  }
                }

                this.method2778(
                  this.graphicsPixels,
                  var0,
                  0,
                  0,
                  var3 >> 14,
                  var4 >> 14,
                  var6,
                  var19,
                );
                var4 = (var4 + var17) | 0;
                var3 = (var3 + var16) | 0;
                var6 = (var6 + var20) | 0;
                var0 = (var0 + this.graphicsPixelsWidth) | 0;
              }
            }
          }
        }
      } else if (var1 <= var2) {
        if (var1 < this.Rasterizer3D_clipHeight) {
          if (var2 > this.Rasterizer3D_clipHeight) {
            var2 = this.Rasterizer3D_clipHeight;
          }

          if (var0 > this.Rasterizer3D_clipHeight) {
            var0 = this.Rasterizer3D_clipHeight;
          }

          var7 = var19 + ((var7 << 8) - var19 * var4);
          if (var2 < var0) {
            var3 = var4 <<= 14;
            if (var1 < 0) {
              var3 = (var3 - var16 * var1) | 0;
              var4 = (var4 - var15 * var1) | 0;
              var7 = (var7 - var20 * var1) | 0;
              var1 = 0;
            }

            var5 <<= 14;
            if (var2 < 0) {
              var5 = (var5 - var17 * var2) | 0;
              var2 = 0;
            }

            if (
              (var2 != var1 && var16 < var15) ||
              (var2 == var1 && var16 > var17)
            ) {
              var0 = (var0 - var2) | 0;
              var2 = (var2 - var1) | 0;
              var1 = this.rasterClipY[var1];

              while (true) {
                --var2;
                if (var2 < 0) {
                  while (true) {
                    --var0;
                    if (var0 < 0) {
                      return;
                    }

                    this.method2778(
                      this.graphicsPixels,
                      var1,
                      0,
                      0,
                      var3 >> 14,
                      var5 >> 14,
                      var7,
                      var19,
                    );
                    var3 = (var3 + var16) | 0;
                    var5 = (var5 + var17) | 0;
                    var7 = (var7 + var20) | 0;
                    var1 = (var1 + this.graphicsPixelsWidth) | 0;
                  }
                }

                this.method2778(
                  this.graphicsPixels,
                  var1,
                  0,
                  0,
                  var3 >> 14,
                  var4 >> 14,
                  var7,
                  var19,
                );
                var3 = (var3 + var16) | 0;
                var4 = (var4 + var15) | 0;
                var7 = (var7 + var20) | 0;
                var1 = (var1 + this.graphicsPixelsWidth) | 0;
              }
            } else {
              var0 = (var0 - var2) | 0;
              var2 = (var2 - var1) | 0;
              var1 = this.rasterClipY[var1];

              while (true) {
                --var2;
                if (var2 < 0) {
                  while (true) {
                    --var0;
                    if (var0 < 0) {
                      return;
                    }

                    this.method2778(
                      this.graphicsPixels,
                      var1,
                      0,
                      0,
                      var5 >> 14,
                      var3 >> 14,
                      var7,
                      var19,
                    );
                    var3 = (var3 + var16) | 0;
                    var5 = (var5 + var17) | 0;
                    var7 = (var7 + var20) | 0;
                    var1 = (var1 + this.graphicsPixelsWidth) | 0;
                  }
                }

                this.method2778(
                  this.graphicsPixels,
                  var1,
                  0,
                  0,
                  var4 >> 14,
                  var3 >> 14,
                  var7,
                  var19,
                );
                var3 = (var3 + var16) | 0;
                var4 = (var4 + var15) | 0;
                var7 = (var7 + var20) | 0;
                var1 = (var1 + this.graphicsPixelsWidth) | 0;
              }
            }
          } else {
            var5 = var4 <<= 14;
            if (var1 < 0) {
              var5 = (var5 - var16 * var1) | 0;
              var4 = (var4 - var15 * var1) | 0;
              var7 = (var7 - var20 * var1) | 0;
              var1 = 0;
            }

            var3 <<= 14;
            if (var0 < 0) {
              var3 = (var3 - var0 * var17) | 0;
              var0 = 0;
            }

            if (var16 < var15) {
              var2 = (var2 - var0) | 0;
              var0 = (var0 - var1) | 0;
              var1 = this.rasterClipY[var1];

              while (true) {
                --var0;
                if (var0 < 0) {
                  while (true) {
                    --var2;
                    if (var2 < 0) {
                      return;
                    }

                    this.method2778(
                      this.graphicsPixels,
                      var1,
                      0,
                      0,
                      var3 >> 14,
                      var4 >> 14,
                      var7,
                      var19,
                    );
                    var3 = (var3 + var17) | 0;
                    var4 = (var4 + var15) | 0;
                    var7 = (var7 + var20) | 0;
                    var1 = (var1 + this.graphicsPixelsWidth) | 0;
                  }
                }

                this.method2778(
                  this.graphicsPixels,
                  var1,
                  0,
                  0,
                  var5 >> 14,
                  var4 >> 14,
                  var7,
                  var19,
                );
                var5 = (var5 + var16) | 0;
                var4 = (var4 + var15) | 0;
                var7 = (var7 + var20) | 0;
                var1 = (var1 + this.graphicsPixelsWidth) | 0;
              }
            } else {
              var2 = (var2 - var0) | 0;
              var0 = (var0 - var1) | 0;
              var1 = this.rasterClipY[var1];

              while (true) {
                --var0;
                if (var0 < 0) {
                  while (true) {
                    --var2;
                    if (var2 < 0) {
                      return;
                    }

                    this.method2778(
                      this.graphicsPixels,
                      var1,
                      0,
                      0,
                      var4 >> 14,
                      var3 >> 14,
                      var7,
                      var19,
                    );
                    var3 = (var3 + var17) | 0;
                    var4 = (var4 + var15) | 0;
                    var7 = (var7 + var20) | 0;
                    var1 = (var1 + this.graphicsPixelsWidth) | 0;
                  }
                }

                this.method2778(
                  this.graphicsPixels,
                  var1,
                  0,
                  0,
                  var4 >> 14,
                  var5 >> 14,
                  var7,
                  var19,
                );
                var5 = (var5 + var16) | 0;
                var4 = (var4 + var15) | 0;
                var7 = (var7 + var20) | 0;
                var1 = (var1 + this.graphicsPixelsWidth) | 0;
              }
            }
          }
        }
      } else if (var2 < this.Rasterizer3D_clipHeight) {
        if (var0 > this.Rasterizer3D_clipHeight) {
          var0 = this.Rasterizer3D_clipHeight;
        }

        if (var1 > this.Rasterizer3D_clipHeight) {
          var1 = this.Rasterizer3D_clipHeight;
        }

        var8 = var19 + ((var8 << 8) - var5 * var19);
        if (var0 < var1) {
          var4 = var5 <<= 14;
          if (var2 < 0) {
            var4 = (var4 - var15 * var2) | 0;
            var5 = (var5 - var17 * var2) | 0;
            var8 = (var8 - var20 * var2) | 0;
            var2 = 0;
          }

          var3 <<= 14;
          if (var0 < 0) {
            var3 = (var3 - var0 * var16) | 0;
            var0 = 0;
          }

          if (var15 < var17) {
            var1 = (var1 - var0) | 0;
            var0 = (var0 - var2) | 0;
            var2 = this.rasterClipY[var2];

            while (true) {
              --var0;
              if (var0 < 0) {
                while (true) {
                  --var1;
                  if (var1 < 0) {
                    return;
                  }

                  this.method2778(
                    this.graphicsPixels,
                    var2,
                    0,
                    0,
                    var4 >> 14,
                    var3 >> 14,
                    var8,
                    var19,
                  );
                  var4 = (var4 + var15) | 0;
                  var3 = (var3 + var16) | 0;
                  var8 = (var8 + var20) | 0;
                  var2 = (var2 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2778(
                this.graphicsPixels,
                var2,
                0,
                0,
                var4 >> 14,
                var5 >> 14,
                var8,
                var19,
              );
              var4 = (var4 + var15) | 0;
              var5 = (var5 + var17) | 0;
              var8 = (var8 + var20) | 0;
              var2 = (var2 + this.graphicsPixelsWidth) | 0;
            }
          } else {
            var1 = (var1 - var0) | 0;
            var0 = (var0 - var2) | 0;
            var2 = this.rasterClipY[var2];

            while (true) {
              --var0;
              if (var0 < 0) {
                while (true) {
                  --var1;
                  if (var1 < 0) {
                    return;
                  }

                  this.method2778(
                    this.graphicsPixels,
                    var2,
                    0,
                    0,
                    var3 >> 14,
                    var4 >> 14,
                    var8,
                    var19,
                  );
                  var4 = (var4 + var15) | 0;
                  var3 = (var3 + var16) | 0;
                  var8 = (var8 + var20) | 0;
                  var2 = (var2 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2778(
                this.graphicsPixels,
                var2,
                0,
                0,
                var5 >> 14,
                var4 >> 14,
                var8,
                var19,
              );
              var4 = (var4 + var15) | 0;
              var5 = (var5 + var17) | 0;
              var8 = (var8 + var20) | 0;
              var2 = (var2 + this.graphicsPixelsWidth) | 0;
            }
          }
        } else {
          var3 = var5 <<= 14;
          if (var2 < 0) {
            var3 = (var3 - var15 * var2) | 0;
            var5 = (var5 - var17 * var2) | 0;
            var8 = (var8 - var20 * var2) | 0;
            var2 = 0;
          }

          var4 <<= 14;
          if (var1 < 0) {
            var4 = (var4 - var16 * var1) | 0;
            var1 = 0;
          }

          if (var15 < var17) {
            var0 = (var0 - var1) | 0;
            var1 = (var1 - var2) | 0;
            var2 = this.rasterClipY[var2];

            while (true) {
              --var1;
              if (var1 < 0) {
                while (true) {
                  --var0;
                  if (var0 < 0) {
                    return;
                  }

                  this.method2778(
                    this.graphicsPixels,
                    var2,
                    0,
                    0,
                    var4 >> 14,
                    var5 >> 14,
                    var8,
                    var19,
                  );
                  var4 = (var4 + var16) | 0;
                  var5 = (var5 + var17) | 0;
                  var8 = (var8 + var20) | 0;
                  var2 = (var2 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2778(
                this.graphicsPixels,
                var2,
                0,
                0,
                var3 >> 14,
                var5 >> 14,
                var8,
                var19,
              );
              var3 = (var3 + var15) | 0;
              var5 = (var5 + var17) | 0;
              var8 = (var8 + var20) | 0;
              var2 = (var2 + this.graphicsPixelsWidth) | 0;
            }
          } else {
            var0 = (var0 - var1) | 0;
            var1 = (var1 - var2) | 0;
            var2 = this.rasterClipY[var2];

            while (true) {
              --var1;
              if (var1 < 0) {
                while (true) {
                  --var0;
                  if (var0 < 0) {
                    return;
                  }

                  this.method2778(
                    this.graphicsPixels,
                    var2,
                    0,
                    0,
                    var5 >> 14,
                    var4 >> 14,
                    var8,
                    var19,
                  );
                  var4 = (var4 + var16) | 0;
                  var5 = (var5 + var17) | 0;
                  var8 = (var8 + var20) | 0;
                  var2 = (var2 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2778(
                this.graphicsPixels,
                var2,
                0,
                0,
                var5 >> 14,
                var3 >> 14,
                var8,
                var19,
              );
              var3 = (var3 + var15) | 0;
              var5 = (var5 + var17) | 0;
              var8 = (var8 + var20) | 0;
              var2 = (var2 + this.graphicsPixelsWidth) | 0;
            }
          }
        }
      }
    }
  }

  method2778(
    var0: Int32Array,
    var1: number,
    var2: number,
    var3: number,
    var4: number,
    var5: number,
    var6: number,
    var7: number,
  ): void {
    if (this.rasterClipEnable) {
      if (var5 > this.rasterClipX) {
        var5 = this.rasterClipX;
      }

      if (var4 < 0) {
        var4 = 0;
      }
    }

    if (var4 < var5) {
      var1 = (var1 + var4) | 0;
      var6 = (var6 + var4 * var7) | 0;
      let var8 = 0;
      let var9 = 0;
      let var10 = 0;
      if (this.rasterGouraudLowRes) {
        var3 = (var5 - var4) >> 2;
        var7 <<= 2;
        if (this.rasterAlpha == 0) {
          if (var3 > 0) {
            do {
              var2 = this.colorPalette[var6 >> 8];
              var6 = (var6 + var7) | 0;
              var0[var1++] = var2;
              var0[var1++] = var2;
              var0[var1++] = var2;
              var0[var1++] = var2;
              --var3;
            } while (var3 > 0);
          }

          var3 = (var5 - var4) & 3;
          if (var3 > 0) {
            var2 = this.colorPalette[var6 >> 8];

            do {
              var0[var1++] = var2;
              --var3;
            } while (var3 > 0);
          }
        } else {
          var8 = this.rasterAlpha;
          var9 = 256 - this.rasterAlpha;
          if (var3 > 0) {
            do {
              var2 = this.colorPalette[var6 >> 8];
              var6 = (var6 + var7) | 0;
              var2 =
                (((var9 * (var2 & 65280)) >> 8) & 65280) +
                (((var9 * (var2 & 16711935)) >> 8) & 16711935);
              var10 = var0[var1];
              var0[var1++] =
                ((((var10 & 16711935) * var8) >> 8) & 16711935) +
                var2 +
                (((var8 * (var10 & 65280)) >> 8) & 65280);
              var10 = var0[var1];
              var0[var1++] =
                ((((var10 & 16711935) * var8) >> 8) & 16711935) +
                var2 +
                (((var8 * (var10 & 65280)) >> 8) & 65280);
              var10 = var0[var1];
              var0[var1++] =
                ((((var10 & 16711935) * var8) >> 8) & 16711935) +
                var2 +
                (((var8 * (var10 & 65280)) >> 8) & 65280);
              var10 = var0[var1];
              var0[var1++] =
                ((((var10 & 16711935) * var8) >> 8) & 16711935) +
                var2 +
                (((var8 * (var10 & 65280)) >> 8) & 65280);
              --var3;
            } while (var3 > 0);
          }

          var3 = (var5 - var4) & 3;
          if (var3 > 0) {
            var2 = this.colorPalette[var6 >> 8];
            var2 =
              (((var9 * (var2 & 65280)) >> 8) & 65280) +
              (((var9 * (var2 & 16711935)) >> 8) & 16711935);

            do {
              var10 = var0[var1];
              var0[var1++] =
                ((((var10 & 16711935) * var8) >> 8) & 16711935) +
                var2 +
                (((var8 * (var10 & 65280)) >> 8) & 65280);
              --var3;
            } while (var3 > 0);
          }
        }
      } else {
        var3 = var5 - var4;
        if (this.rasterAlpha == 0) {
          do {
            var0[var1++] = this.colorPalette[var6 >> 8];
            var6 = (var6 + var7) | 0;
            --var3;
          } while (var3 > 0);
        } else {
          var8 = this.rasterAlpha;
          var9 = 256 - this.rasterAlpha;

          do {
            var2 = this.colorPalette[var6 >> 8];
            var6 = (var6 + var7) | 0;
            var2 =
              (((var9 * (var2 & 65280)) >> 8) & 65280) +
              (((var9 * (var2 & 16711935)) >> 8) & 16711935);
            var10 = var0[var1];
            var0[var1++] =
              ((((var10 & 16711935) * var8) >> 8) & 16711935) +
              var2 +
              (((var8 * (var10 & 65280)) >> 8) & 65280);
            --var3;
          } while (var3 > 0);
        }
      }
    }
  }

  rasterFlat(
    var0: number,
    var1: number,
    var2: number,
    var3: number,
    var4: number,
    var5: number,
    var6: number,
  ): void {
    let var7 = 0;
    if (var0 != var1) {
      var7 = (((var4 - var3) << 14) / (var1 - var0)) | 0;
    }

    let var8 = 0;
    if (var2 != var1) {
      var8 = (((var5 - var4) << 14) / (var2 - var1)) | 0;
    }

    let var9 = 0;
    if (var0 != var2) {
      var9 = (((var3 - var5) << 14) / (var0 - var2)) | 0;
    }

    if (var0 <= var1 && var0 <= var2) {
      if (var0 < this.Rasterizer3D_clipHeight) {
        if (var1 > this.Rasterizer3D_clipHeight) {
          var1 = this.Rasterizer3D_clipHeight;
        }

        if (var2 > this.Rasterizer3D_clipHeight) {
          var2 = this.Rasterizer3D_clipHeight;
        }

        if (var1 < var2) {
          var5 = var3 <<= 14;
          if (var0 < 0) {
            var5 = (var5 - var0 * var9) | 0;
            var3 = (var3 - var0 * var7) | 0;
            var0 = 0;
          }

          var4 <<= 14;
          if (var1 < 0) {
            var4 = (var4 - var8 * var1) | 0;
            var1 = 0;
          }

          if (
            (var0 == var1 || var9 >= var7) &&
            (var0 != var1 || var9 <= var8)
          ) {
            var2 = (var2 - var1) | 0;
            var1 = (var1 - var0) | 0;
            var0 = this.rasterClipY[var0];

            while (true) {
              --var1;
              if (var1 < 0) {
                while (true) {
                  --var2;
                  if (var2 < 0) {
                    return;
                  }

                  this.method2842(
                    this.graphicsPixels,
                    var0,
                    var6,
                    0,
                    var4 >> 14,
                    var5 >> 14,
                  );
                  var5 = (var5 + var9) | 0;
                  var4 = (var4 + var8) | 0;
                  var0 = (var0 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2842(
                this.graphicsPixels,
                var0,
                var6,
                0,
                var3 >> 14,
                var5 >> 14,
              );
              var5 = (var5 + var9) | 0;
              var3 = (var3 + var7) | 0;
              var0 = (var0 + this.graphicsPixelsWidth) | 0;
            }
          } else {
            var2 = (var2 - var1) | 0;
            var1 = (var1 - var0) | 0;
            var0 = this.rasterClipY[var0];

            while (true) {
              --var1;
              if (var1 < 0) {
                while (true) {
                  --var2;
                  if (var2 < 0) {
                    return;
                  }

                  this.method2842(
                    this.graphicsPixels,
                    var0,
                    var6,
                    0,
                    var5 >> 14,
                    var4 >> 14,
                  );
                  var5 = (var5 + var9) | 0;
                  var4 = (var4 + var8) | 0;
                  var0 = (var0 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2842(
                this.graphicsPixels,
                var0,
                var6,
                0,
                var5 >> 14,
                var3 >> 14,
              );
              var5 = (var5 + var9) | 0;
              var3 = (var3 + var7) | 0;
              var0 = (var0 + this.graphicsPixelsWidth) | 0;
            }
          }
        } else {
          var4 = var3 <<= 14;
          if (var0 < 0) {
            var4 = (var4 - var0 * var9) | 0;
            var3 = (var3 - var0 * var7) | 0;
            var0 = 0;
          }

          var5 <<= 14;
          if (var2 < 0) {
            var5 = (var5 - var8 * var2) | 0;
            var2 = 0;
          }

          if ((var0 != var2 && var9 < var7) || (var0 == var2 && var8 > var7)) {
            var1 = (var1 - var2) | 0;
            var2 = (var2 - var0) | 0;
            var0 = this.rasterClipY[var0];

            while (true) {
              --var2;
              if (var2 < 0) {
                while (true) {
                  --var1;
                  if (var1 < 0) {
                    return;
                  }

                  this.method2842(
                    this.graphicsPixels,
                    var0,
                    var6,
                    0,
                    var5 >> 14,
                    var3 >> 14,
                  );
                  var5 = (var5 + var8) | 0;
                  var3 = (var3 + var7) | 0;
                  var0 = (var0 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2842(
                this.graphicsPixels,
                var0,
                var6,
                0,
                var4 >> 14,
                var3 >> 14,
              );
              var4 = (var4 + var9) | 0;
              var3 = (var3 + var7) | 0;
              var0 = (var0 + this.graphicsPixelsWidth) | 0;
            }
          } else {
            var1 = (var1 - var2) | 0;
            var2 = (var2 - var0) | 0;
            var0 = this.rasterClipY[var0];

            while (true) {
              --var2;
              if (var2 < 0) {
                while (true) {
                  --var1;
                  if (var1 < 0) {
                    return;
                  }

                  this.method2842(
                    this.graphicsPixels,
                    var0,
                    var6,
                    0,
                    var3 >> 14,
                    var5 >> 14,
                  );
                  var5 = (var5 + var8) | 0;
                  var3 = (var3 + var7) | 0;
                  var0 = (var0 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2842(
                this.graphicsPixels,
                var0,
                var6,
                0,
                var3 >> 14,
                var4 >> 14,
              );
              var4 = (var4 + var9) | 0;
              var3 = (var3 + var7) | 0;
              var0 = (var0 + this.graphicsPixelsWidth) | 0;
            }
          }
        }
      }
    } else if (var1 <= var2) {
      if (var1 < this.Rasterizer3D_clipHeight) {
        if (var2 > this.Rasterizer3D_clipHeight) {
          var2 = this.Rasterizer3D_clipHeight;
        }

        if (var0 > this.Rasterizer3D_clipHeight) {
          var0 = this.Rasterizer3D_clipHeight;
        }

        if (var2 < var0) {
          var3 = var4 <<= 14;
          if (var1 < 0) {
            var3 = (var3 - var7 * var1) | 0;
            var4 = (var4 - var8 * var1) | 0;
            var1 = 0;
          }

          var5 <<= 14;
          if (var2 < 0) {
            var5 = (var5 - var9 * var2) | 0;
            var2 = 0;
          }

          if (
            (var2 == var1 || var7 >= var8) &&
            (var2 != var1 || var7 <= var9)
          ) {
            var0 = (var0 - var2) | 0;
            var2 = (var2 - var1) | 0;
            var1 = this.rasterClipY[var1];

            while (true) {
              --var2;
              if (var2 < 0) {
                while (true) {
                  --var0;
                  if (var0 < 0) {
                    return;
                  }

                  this.method2842(
                    this.graphicsPixels,
                    var1,
                    var6,
                    0,
                    var5 >> 14,
                    var3 >> 14,
                  );
                  var3 = (var3 + var7) | 0;
                  var5 = (var5 + var9) | 0;
                  var1 = (var1 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2842(
                this.graphicsPixels,
                var1,
                var6,
                0,
                var4 >> 14,
                var3 >> 14,
              );
              var3 = (var3 + var7) | 0;
              var4 = (var4 + var8) | 0;
              var1 = (var1 + this.graphicsPixelsWidth) | 0;
            }
          } else {
            var0 = (var0 - var2) | 0;
            var2 = (var2 - var1) | 0;
            var1 = this.rasterClipY[var1];

            while (true) {
              --var2;
              if (var2 < 0) {
                while (true) {
                  --var0;
                  if (var0 < 0) {
                    return;
                  }

                  this.method2842(
                    this.graphicsPixels,
                    var1,
                    var6,
                    0,
                    var3 >> 14,
                    var5 >> 14,
                  );
                  var3 = (var3 + var7) | 0;
                  var5 = (var5 + var9) | 0;
                  var1 = (var1 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2842(
                this.graphicsPixels,
                var1,
                var6,
                0,
                var3 >> 14,
                var4 >> 14,
              );
              var3 = (var3 + var7) | 0;
              var4 = (var4 + var8) | 0;
              var1 = (var1 + this.graphicsPixelsWidth) | 0;
            }
          }
        } else {
          var5 = var4 <<= 14;
          if (var1 < 0) {
            var5 = (var5 - var7 * var1) | 0;
            var4 = (var4 - var8 * var1) | 0;
            var1 = 0;
          }

          var3 <<= 14;
          if (var0 < 0) {
            var3 = (var3 - var0 * var9) | 0;
            var0 = 0;
          }

          if (var7 < var8) {
            var2 = (var2 - var0) | 0;
            var0 = (var0 - var1) | 0;
            var1 = this.rasterClipY[var1];

            while (true) {
              --var0;
              if (var0 < 0) {
                while (true) {
                  --var2;
                  if (var2 < 0) {
                    return;
                  }

                  this.method2842(
                    this.graphicsPixels,
                    var1,
                    var6,
                    0,
                    var3 >> 14,
                    var4 >> 14,
                  );
                  var3 = (var3 + var9) | 0;
                  var4 = (var4 + var8) | 0;
                  var1 = (var1 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2842(
                this.graphicsPixels,
                var1,
                var6,
                0,
                var5 >> 14,
                var4 >> 14,
              );
              var5 = (var5 + var7) | 0;
              var4 = (var4 + var8) | 0;
              var1 = (var1 + this.graphicsPixelsWidth) | 0;
            }
          } else {
            var2 = (var2 - var0) | 0;
            var0 = (var0 - var1) | 0;
            var1 = this.rasterClipY[var1];

            while (true) {
              --var0;
              if (var0 < 0) {
                while (true) {
                  --var2;
                  if (var2 < 0) {
                    return;
                  }

                  this.method2842(
                    this.graphicsPixels,
                    var1,
                    var6,
                    0,
                    var4 >> 14,
                    var3 >> 14,
                  );
                  var3 = (var3 + var9) | 0;
                  var4 = (var4 + var8) | 0;
                  var1 = (var1 + this.graphicsPixelsWidth) | 0;
                }
              }

              this.method2842(
                this.graphicsPixels,
                var1,
                var6,
                0,
                var4 >> 14,
                var5 >> 14,
              );
              var5 = (var5 + var7) | 0;
              var4 = (var4 + var8) | 0;
              var1 = (var1 + this.graphicsPixelsWidth) | 0;
            }
          }
        }
      }
    } else if (var2 < this.Rasterizer3D_clipHeight) {
      if (var0 > this.Rasterizer3D_clipHeight) {
        var0 = this.Rasterizer3D_clipHeight;
      }

      if (var1 > this.Rasterizer3D_clipHeight) {
        var1 = this.Rasterizer3D_clipHeight;
      }

      if (var0 < var1) {
        var4 = var5 <<= 14;
        if (var2 < 0) {
          var4 = (var4 - var8 * var2) | 0;
          var5 = (var5 - var9 * var2) | 0;
          var2 = 0;
        }

        var3 <<= 14;
        if (var0 < 0) {
          var3 = (var3 - var0 * var7) | 0;
          var0 = 0;
        }

        if (var8 < var9) {
          var1 = (var1 - var0) | 0;
          var0 = (var0 - var2) | 0;
          var2 = this.rasterClipY[var2];

          while (true) {
            --var0;
            if (var0 < 0) {
              while (true) {
                --var1;
                if (var1 < 0) {
                  return;
                }

                this.method2842(
                  this.graphicsPixels,
                  var2,
                  var6,
                  0,
                  var4 >> 14,
                  var3 >> 14,
                );
                var4 = (var4 + var8) | 0;
                var3 = (var3 + var7) | 0;
                var2 = (var2 + this.graphicsPixelsWidth) | 0;
              }
            }

            this.method2842(
              this.graphicsPixels,
              var2,
              var6,
              0,
              var4 >> 14,
              var5 >> 14,
            );
            var4 = (var4 + var8) | 0;
            var5 = (var5 + var9) | 0;
            var2 = (var2 + this.graphicsPixelsWidth) | 0;
          }
        } else {
          var1 = (var1 - var0) | 0;
          var0 = (var0 - var2) | 0;
          var2 = this.rasterClipY[var2];

          while (true) {
            --var0;
            if (var0 < 0) {
              while (true) {
                --var1;
                if (var1 < 0) {
                  return;
                }

                this.method2842(
                  this.graphicsPixels,
                  var2,
                  var6,
                  0,
                  var3 >> 14,
                  var4 >> 14,
                );
                var4 = (var4 + var8) | 0;
                var3 = (var3 + var7) | 0;
                var2 = (var2 + this.graphicsPixelsWidth) | 0;
              }
            }

            this.method2842(
              this.graphicsPixels,
              var2,
              var6,
              0,
              var5 >> 14,
              var4 >> 14,
            );
            var4 = (var4 + var8) | 0;
            var5 = (var5 + var9) | 0;
            var2 = (var2 + this.graphicsPixelsWidth) | 0;
          }
        }
      } else {
        var3 = var5 <<= 14;
        if (var2 < 0) {
          var3 = (var3 - var8 * var2) | 0;
          var5 = (var5 - var9 * var2) | 0;
          var2 = 0;
        }

        var4 <<= 14;
        if (var1 < 0) {
          var4 = (var4 - var7 * var1) | 0;
          var1 = 0;
        }

        if (var8 < var9) {
          var0 = (var0 - var1) | 0;
          var1 = (var1 - var2) | 0;
          var2 = this.rasterClipY[var2];

          while (true) {
            --var1;
            if (var1 < 0) {
              while (true) {
                --var0;
                if (var0 < 0) {
                  return;
                }

                this.method2842(
                  this.graphicsPixels,
                  var2,
                  var6,
                  0,
                  var4 >> 14,
                  var5 >> 14,
                );
                var4 = (var4 + var7) | 0;
                var5 = (var5 + var9) | 0;
                var2 = (var2 + this.graphicsPixelsWidth) | 0;
              }
            }

            this.method2842(
              this.graphicsPixels,
              var2,
              var6,
              0,
              var3 >> 14,
              var5 >> 14,
            );
            var3 = (var3 + var8) | 0;
            var5 = (var5 + var9) | 0;
            var2 = (var2 + this.graphicsPixelsWidth) | 0;
          }
        } else {
          var0 = (var0 - var1) | 0;
          var1 = (var1 - var2) | 0;
          var2 = this.rasterClipY[var2];

          while (true) {
            --var1;
            if (var1 < 0) {
              while (true) {
                --var0;
                if (var0 < 0) {
                  return;
                }

                this.method2842(
                  this.graphicsPixels,
                  var2,
                  var6,
                  0,
                  var5 >> 14,
                  var4 >> 14,
                );
                var4 = (var4 + var7) | 0;
                var5 = (var5 + var9) | 0;
                var2 = (var2 + this.graphicsPixelsWidth) | 0;
              }
            }

            this.method2842(
              this.graphicsPixels,
              var2,
              var6,
              0,
              var5 >> 14,
              var3 >> 14,
            );
            var3 = (var3 + var8) | 0;
            var5 = (var5 + var9) | 0;
            var2 = (var2 + this.graphicsPixelsWidth) | 0;
          }
        }
      }
    }
  }

  method2842(
    var0: Int32Array,
    var1: number,
    var2: number,
    var3: number,
    var4: number,
    var5: number,
  ): void {
    if (this.rasterClipEnable) {
      if (var5 > this.rasterClipX) {
        var5 = this.rasterClipX;
      }

      if (var4 < 0) {
        var4 = 0;
      }
    }

    if (var4 < var5) {
      var1 = (var1 + var4) | 0;
      var3 = (var5 - var4) >> 2;
      if (this.rasterAlpha != 0) {
        if (this.rasterAlpha == 254) {
          while (true) {
            --var3;
            if (var3 < 0) {
              var3 = (var5 - var4) & 3;

              while (true) {
                --var3;
                if (var3 < 0) {
                  return;
                }

                var0[var1++] = var0[var1];
              }
            }

            var0[var1++] = var0[var1];
            var0[var1++] = var0[var1];
            var0[var1++] = var0[var1];
            var0[var1++] = var0[var1];
          }
        } else {
          const var6 = this.rasterAlpha;
          const var7 = 256 - this.rasterAlpha;
          var2 =
            (((var7 * (var2 & 65280)) >> 8) & 65280) +
            (((var7 * (var2 & 16711935)) >> 8) & 16711935);

          while (true) {
            --var3;
            let var8 = 0;
            if (var3 < 0) {
              var3 = (var5 - var4) & 3;

              while (true) {
                --var3;
                if (var3 < 0) {
                  return;
                }

                var8 = var0[var1];
                var0[var1++] =
                  ((((var8 & 16711935) * var6) >> 8) & 16711935) +
                  var2 +
                  (((var6 * (var8 & 65280)) >> 8) & 65280);
              }
            }

            var8 = var0[var1];
            var0[var1++] =
              ((((var8 & 16711935) * var6) >> 8) & 16711935) +
              var2 +
              (((var6 * (var8 & 65280)) >> 8) & 65280);
            var8 = var0[var1];
            var0[var1++] =
              ((((var8 & 16711935) * var6) >> 8) & 16711935) +
              var2 +
              (((var6 * (var8 & 65280)) >> 8) & 65280);
            var8 = var0[var1];
            var0[var1++] =
              ((((var8 & 16711935) * var6) >> 8) & 16711935) +
              var2 +
              (((var6 * (var8 & 65280)) >> 8) & 65280);
            var8 = var0[var1];
            var0[var1++] =
              ((((var8 & 16711935) * var6) >> 8) & 16711935) +
              var2 +
              (((var6 * (var8 & 65280)) >> 8) & 65280);
          }
        }
      } else {
        while (true) {
          --var3;
          if (var3 < 0) {
            var3 = (var5 - var4) & 3;

            while (true) {
              --var3;
              if (var3 < 0) {
                return;
              }

              var0[var1++] = var2;
            }
          }

          var0[var1++] = var2;
          var0[var1++] = var2;
          var0[var1++] = var2;
          var0[var1++] = var2;
        }
      }
    }
  }

  rasterTextureAffine(
    var0: number,
    var1: number,
    var2: number,
    var3: number,
    var4: number,
    var5: number,
    var6: number,
    var7: number,
    var8: number,
    var9: number,
    var10: number,
    var11: number,
    var12: number,
    var13: number,
    var14: number,
    var15: number,
    var16: number,
    var17: number,
    var18: number,
  ): void {
    const var19 = this.textureProvider.load(var18);
    let var20 = 0;
    if (var19 == null) {
      var20 = this.textureProvider.getAverageTextureRGB(var18);
      this.rasterGouraud(
        var0,
        var1,
        var2,
        var3,
        var4,
        var5,
        IconRaster.method2794(var20, var6),
        IconRaster.method2794(var20, var7),
        IconRaster.method2794(var20, var8),
      );
    } else {
      this.lowMem = this.textureProvider.vmethod3066(var18);
      this.field1909 = this.textureProvider.vmethod3057(var18);
      var20 = var4 - var3;
      const var21 = var1 - var0;
      const var22 = var5 - var3;
      const var23 = var2 - var0;
      const var24 = var7 - var6;
      const var25 = var8 - var6;
      let var26 = 0;
      if (var0 != var1) {
        var26 = (((var4 - var3) << 14) / (var1 - var0)) | 0;
      }

      let var27 = 0;
      if (var2 != var1) {
        var27 = (((var5 - var4) << 14) / (var2 - var1)) | 0;
      }

      let var28 = 0;
      if (var0 != var2) {
        var28 = (((var3 - var5) << 14) / (var0 - var2)) | 0;
      }

      const var29 = (var20 * var23 - var22 * var21) | 0;
      if (var29 != 0) {
        const var30 = (((var24 * var23 - var25 * var21) << 9) / var29) | 0;
        const var31 = (((var25 * var20 - var24 * var22) << 9) / var29) | 0;
        var10 = var9 - var10;
        var13 = var12 - var13;
        var16 = var15 - var16;
        var11 = (var11 - var9) | 0;
        var14 = (var14 - var12) | 0;
        var17 = (var17 - var15) | 0;
        let var32 = (var11 * var12 - var9 * var14) << 14;
        const var33 =
          Math.trunc(
            (((var15 * var14 - var17 * var12) | 0) * 131072) /
              this.Rasterizer3D_zoom,
          ) | 0;
        const var34 =
          Math.trunc(
            (((var17 * var9 - var11 * var15) | 0) * 16384) /
              this.Rasterizer3D_zoom,
          ) | 0;
        let var35 = (var10 * var12 - var13 * var9) << 14;
        const var36 =
          Math.trunc(
            (((var13 * var15 - var16 * var12) | 0) * 131072) /
              this.Rasterizer3D_zoom,
          ) | 0;
        const var37 =
          Math.trunc(
            (((var16 * var9 - var10 * var15) | 0) * 16384) /
              this.Rasterizer3D_zoom,
          ) | 0;
        let var38 = (var13 * var11 - var10 * var14) << 14;
        const var39 =
          Math.trunc(
            (((var16 * var14 - var13 * var17) | 0) * 131072) /
              this.Rasterizer3D_zoom,
          ) | 0;
        const var40 =
          Math.trunc(
            (((var17 * var10 - var11 * var16) | 0) * 16384) /
              this.Rasterizer3D_zoom,
          ) | 0;
        let var41 = 0;
        if (var0 <= var1 && var0 <= var2) {
          if (var0 < this.Rasterizer3D_clipHeight) {
            if (var1 > this.Rasterizer3D_clipHeight) {
              var1 = this.Rasterizer3D_clipHeight;
            }

            if (var2 > this.Rasterizer3D_clipHeight) {
              var2 = this.Rasterizer3D_clipHeight;
            }

            var6 = var30 + ((var6 << 9) - var3 * var30);
            if (var1 < var2) {
              var5 = var3 <<= 14;
              if (var0 < 0) {
                var5 = (var5 - var0 * var28) | 0;
                var3 = (var3 - var0 * var26) | 0;
                var6 = (var6 - var0 * var31) | 0;
                var0 = 0;
              }

              var4 <<= 14;
              if (var1 < 0) {
                var4 = (var4 - var27 * var1) | 0;
                var1 = 0;
              }

              var41 = var0 - this.centerY;
              var32 = (var32 + var34 * var41) | 0;
              var35 = (var35 + var37 * var41) | 0;
              var38 = (var38 + var40 * var41) | 0;
              if (
                (var0 == var1 || var28 >= var26) &&
                (var0 != var1 || var28 <= var27)
              ) {
                var2 = (var2 - var1) | 0;
                var1 = (var1 - var0) | 0;
                var0 = this.rasterClipY[var0];

                while (true) {
                  --var1;
                  if (var1 < 0) {
                    while (true) {
                      --var2;
                      if (var2 < 0) {
                        return;
                      }

                      this.method2791(
                        this.graphicsPixels,
                        var19,
                        0,
                        0,
                        var0,
                        var4 >> 14,
                        var5 >> 14,
                        var6,
                        var30,
                        var32,
                        var35,
                        var38,
                        var33,
                        var36,
                        var39,
                      );
                      var5 = (var5 + var28) | 0;
                      var4 = (var4 + var27) | 0;
                      var6 = (var6 + var31) | 0;
                      var0 = (var0 + this.graphicsPixelsWidth) | 0;
                      var32 = (var32 + var34) | 0;
                      var35 = (var35 + var37) | 0;
                      var38 = (var38 + var40) | 0;
                    }
                  }

                  this.method2791(
                    this.graphicsPixels,
                    var19,
                    0,
                    0,
                    var0,
                    var3 >> 14,
                    var5 >> 14,
                    var6,
                    var30,
                    var32,
                    var35,
                    var38,
                    var33,
                    var36,
                    var39,
                  );
                  var5 = (var5 + var28) | 0;
                  var3 = (var3 + var26) | 0;
                  var6 = (var6 + var31) | 0;
                  var0 = (var0 + this.graphicsPixelsWidth) | 0;
                  var32 = (var32 + var34) | 0;
                  var35 = (var35 + var37) | 0;
                  var38 = (var38 + var40) | 0;
                }
              } else {
                var2 = (var2 - var1) | 0;
                var1 = (var1 - var0) | 0;
                var0 = this.rasterClipY[var0];

                while (true) {
                  --var1;
                  if (var1 < 0) {
                    while (true) {
                      --var2;
                      if (var2 < 0) {
                        return;
                      }

                      this.method2791(
                        this.graphicsPixels,
                        var19,
                        0,
                        0,
                        var0,
                        var5 >> 14,
                        var4 >> 14,
                        var6,
                        var30,
                        var32,
                        var35,
                        var38,
                        var33,
                        var36,
                        var39,
                      );
                      var5 = (var5 + var28) | 0;
                      var4 = (var4 + var27) | 0;
                      var6 = (var6 + var31) | 0;
                      var0 = (var0 + this.graphicsPixelsWidth) | 0;
                      var32 = (var32 + var34) | 0;
                      var35 = (var35 + var37) | 0;
                      var38 = (var38 + var40) | 0;
                    }
                  }

                  this.method2791(
                    this.graphicsPixels,
                    var19,
                    0,
                    0,
                    var0,
                    var5 >> 14,
                    var3 >> 14,
                    var6,
                    var30,
                    var32,
                    var35,
                    var38,
                    var33,
                    var36,
                    var39,
                  );
                  var5 = (var5 + var28) | 0;
                  var3 = (var3 + var26) | 0;
                  var6 = (var6 + var31) | 0;
                  var0 = (var0 + this.graphicsPixelsWidth) | 0;
                  var32 = (var32 + var34) | 0;
                  var35 = (var35 + var37) | 0;
                  var38 = (var38 + var40) | 0;
                }
              }
            } else {
              var4 = var3 <<= 14;
              if (var0 < 0) {
                var4 = (var4 - var0 * var28) | 0;
                var3 = (var3 - var0 * var26) | 0;
                var6 = (var6 - var0 * var31) | 0;
                var0 = 0;
              }

              var5 <<= 14;
              if (var2 < 0) {
                var5 = (var5 - var27 * var2) | 0;
                var2 = 0;
              }

              var41 = var0 - this.centerY;
              var32 = (var32 + var34 * var41) | 0;
              var35 = (var35 + var37 * var41) | 0;
              var38 = (var38 + var40 * var41) | 0;
              if (
                (var0 != var2 && var28 < var26) ||
                (var0 == var2 && var27 > var26)
              ) {
                var1 = (var1 - var2) | 0;
                var2 = (var2 - var0) | 0;
                var0 = this.rasterClipY[var0];

                while (true) {
                  --var2;
                  if (var2 < 0) {
                    while (true) {
                      --var1;
                      if (var1 < 0) {
                        return;
                      }

                      this.method2791(
                        this.graphicsPixels,
                        var19,
                        0,
                        0,
                        var0,
                        var5 >> 14,
                        var3 >> 14,
                        var6,
                        var30,
                        var32,
                        var35,
                        var38,
                        var33,
                        var36,
                        var39,
                      );
                      var5 = (var5 + var27) | 0;
                      var3 = (var3 + var26) | 0;
                      var6 = (var6 + var31) | 0;
                      var0 = (var0 + this.graphicsPixelsWidth) | 0;
                      var32 = (var32 + var34) | 0;
                      var35 = (var35 + var37) | 0;
                      var38 = (var38 + var40) | 0;
                    }
                  }

                  this.method2791(
                    this.graphicsPixels,
                    var19,
                    0,
                    0,
                    var0,
                    var4 >> 14,
                    var3 >> 14,
                    var6,
                    var30,
                    var32,
                    var35,
                    var38,
                    var33,
                    var36,
                    var39,
                  );
                  var4 = (var4 + var28) | 0;
                  var3 = (var3 + var26) | 0;
                  var6 = (var6 + var31) | 0;
                  var0 = (var0 + this.graphicsPixelsWidth) | 0;
                  var32 = (var32 + var34) | 0;
                  var35 = (var35 + var37) | 0;
                  var38 = (var38 + var40) | 0;
                }
              } else {
                var1 = (var1 - var2) | 0;
                var2 = (var2 - var0) | 0;
                var0 = this.rasterClipY[var0];

                while (true) {
                  --var2;
                  if (var2 < 0) {
                    while (true) {
                      --var1;
                      if (var1 < 0) {
                        return;
                      }

                      this.method2791(
                        this.graphicsPixels,
                        var19,
                        0,
                        0,
                        var0,
                        var3 >> 14,
                        var5 >> 14,
                        var6,
                        var30,
                        var32,
                        var35,
                        var38,
                        var33,
                        var36,
                        var39,
                      );
                      var5 = (var5 + var27) | 0;
                      var3 = (var3 + var26) | 0;
                      var6 = (var6 + var31) | 0;
                      var0 = (var0 + this.graphicsPixelsWidth) | 0;
                      var32 = (var32 + var34) | 0;
                      var35 = (var35 + var37) | 0;
                      var38 = (var38 + var40) | 0;
                    }
                  }

                  this.method2791(
                    this.graphicsPixels,
                    var19,
                    0,
                    0,
                    var0,
                    var3 >> 14,
                    var4 >> 14,
                    var6,
                    var30,
                    var32,
                    var35,
                    var38,
                    var33,
                    var36,
                    var39,
                  );
                  var4 = (var4 + var28) | 0;
                  var3 = (var3 + var26) | 0;
                  var6 = (var6 + var31) | 0;
                  var0 = (var0 + this.graphicsPixelsWidth) | 0;
                  var32 = (var32 + var34) | 0;
                  var35 = (var35 + var37) | 0;
                  var38 = (var38 + var40) | 0;
                }
              }
            }
          }
        } else if (var1 <= var2) {
          if (var1 < this.Rasterizer3D_clipHeight) {
            if (var2 > this.Rasterizer3D_clipHeight) {
              var2 = this.Rasterizer3D_clipHeight;
            }

            if (var0 > this.Rasterizer3D_clipHeight) {
              var0 = this.Rasterizer3D_clipHeight;
            }

            var7 = var30 + ((var7 << 9) - var30 * var4);
            if (var2 < var0) {
              var3 = var4 <<= 14;
              if (var1 < 0) {
                var3 = (var3 - var26 * var1) | 0;
                var4 = (var4 - var27 * var1) | 0;
                var7 = (var7 - var31 * var1) | 0;
                var1 = 0;
              }

              var5 <<= 14;
              if (var2 < 0) {
                var5 = (var5 - var28 * var2) | 0;
                var2 = 0;
              }

              var41 = var1 - this.centerY;
              var32 = (var32 + var34 * var41) | 0;
              var35 = (var35 + var37 * var41) | 0;
              var38 = (var38 + var40 * var41) | 0;
              if (
                (var2 == var1 || var26 >= var27) &&
                (var2 != var1 || var26 <= var28)
              ) {
                var0 = (var0 - var2) | 0;
                var2 = (var2 - var1) | 0;
                var1 = this.rasterClipY[var1];

                while (true) {
                  --var2;
                  if (var2 < 0) {
                    while (true) {
                      --var0;
                      if (var0 < 0) {
                        return;
                      }

                      this.method2791(
                        this.graphicsPixels,
                        var19,
                        0,
                        0,
                        var1,
                        var5 >> 14,
                        var3 >> 14,
                        var7,
                        var30,
                        var32,
                        var35,
                        var38,
                        var33,
                        var36,
                        var39,
                      );
                      var3 = (var3 + var26) | 0;
                      var5 = (var5 + var28) | 0;
                      var7 = (var7 + var31) | 0;
                      var1 = (var1 + this.graphicsPixelsWidth) | 0;
                      var32 = (var32 + var34) | 0;
                      var35 = (var35 + var37) | 0;
                      var38 = (var38 + var40) | 0;
                    }
                  }

                  this.method2791(
                    this.graphicsPixels,
                    var19,
                    0,
                    0,
                    var1,
                    var4 >> 14,
                    var3 >> 14,
                    var7,
                    var30,
                    var32,
                    var35,
                    var38,
                    var33,
                    var36,
                    var39,
                  );
                  var3 = (var3 + var26) | 0;
                  var4 = (var4 + var27) | 0;
                  var7 = (var7 + var31) | 0;
                  var1 = (var1 + this.graphicsPixelsWidth) | 0;
                  var32 = (var32 + var34) | 0;
                  var35 = (var35 + var37) | 0;
                  var38 = (var38 + var40) | 0;
                }
              } else {
                var0 = (var0 - var2) | 0;
                var2 = (var2 - var1) | 0;
                var1 = this.rasterClipY[var1];

                while (true) {
                  --var2;
                  if (var2 < 0) {
                    while (true) {
                      --var0;
                      if (var0 < 0) {
                        return;
                      }

                      this.method2791(
                        this.graphicsPixels,
                        var19,
                        0,
                        0,
                        var1,
                        var3 >> 14,
                        var5 >> 14,
                        var7,
                        var30,
                        var32,
                        var35,
                        var38,
                        var33,
                        var36,
                        var39,
                      );
                      var3 = (var3 + var26) | 0;
                      var5 = (var5 + var28) | 0;
                      var7 = (var7 + var31) | 0;
                      var1 = (var1 + this.graphicsPixelsWidth) | 0;
                      var32 = (var32 + var34) | 0;
                      var35 = (var35 + var37) | 0;
                      var38 = (var38 + var40) | 0;
                    }
                  }

                  this.method2791(
                    this.graphicsPixels,
                    var19,
                    0,
                    0,
                    var1,
                    var3 >> 14,
                    var4 >> 14,
                    var7,
                    var30,
                    var32,
                    var35,
                    var38,
                    var33,
                    var36,
                    var39,
                  );
                  var3 = (var3 + var26) | 0;
                  var4 = (var4 + var27) | 0;
                  var7 = (var7 + var31) | 0;
                  var1 = (var1 + this.graphicsPixelsWidth) | 0;
                  var32 = (var32 + var34) | 0;
                  var35 = (var35 + var37) | 0;
                  var38 = (var38 + var40) | 0;
                }
              }
            } else {
              var5 = var4 <<= 14;
              if (var1 < 0) {
                var5 = (var5 - var26 * var1) | 0;
                var4 = (var4 - var27 * var1) | 0;
                var7 = (var7 - var31 * var1) | 0;
                var1 = 0;
              }

              var3 <<= 14;
              if (var0 < 0) {
                var3 = (var3 - var0 * var28) | 0;
                var0 = 0;
              }

              var41 = var1 - this.centerY;
              var32 = (var32 + var34 * var41) | 0;
              var35 = (var35 + var37 * var41) | 0;
              var38 = (var38 + var40 * var41) | 0;
              if (var26 < var27) {
                var2 = (var2 - var0) | 0;
                var0 = (var0 - var1) | 0;
                var1 = this.rasterClipY[var1];

                while (true) {
                  --var0;
                  if (var0 < 0) {
                    while (true) {
                      --var2;
                      if (var2 < 0) {
                        return;
                      }

                      this.method2791(
                        this.graphicsPixels,
                        var19,
                        0,
                        0,
                        var1,
                        var3 >> 14,
                        var4 >> 14,
                        var7,
                        var30,
                        var32,
                        var35,
                        var38,
                        var33,
                        var36,
                        var39,
                      );
                      var3 = (var3 + var28) | 0;
                      var4 = (var4 + var27) | 0;
                      var7 = (var7 + var31) | 0;
                      var1 = (var1 + this.graphicsPixelsWidth) | 0;
                      var32 = (var32 + var34) | 0;
                      var35 = (var35 + var37) | 0;
                      var38 = (var38 + var40) | 0;
                    }
                  }

                  this.method2791(
                    this.graphicsPixels,
                    var19,
                    0,
                    0,
                    var1,
                    var5 >> 14,
                    var4 >> 14,
                    var7,
                    var30,
                    var32,
                    var35,
                    var38,
                    var33,
                    var36,
                    var39,
                  );
                  var5 = (var5 + var26) | 0;
                  var4 = (var4 + var27) | 0;
                  var7 = (var7 + var31) | 0;
                  var1 = (var1 + this.graphicsPixelsWidth) | 0;
                  var32 = (var32 + var34) | 0;
                  var35 = (var35 + var37) | 0;
                  var38 = (var38 + var40) | 0;
                }
              } else {
                var2 = (var2 - var0) | 0;
                var0 = (var0 - var1) | 0;
                var1 = this.rasterClipY[var1];

                while (true) {
                  --var0;
                  if (var0 < 0) {
                    while (true) {
                      --var2;
                      if (var2 < 0) {
                        return;
                      }

                      this.method2791(
                        this.graphicsPixels,
                        var19,
                        0,
                        0,
                        var1,
                        var4 >> 14,
                        var3 >> 14,
                        var7,
                        var30,
                        var32,
                        var35,
                        var38,
                        var33,
                        var36,
                        var39,
                      );
                      var3 = (var3 + var28) | 0;
                      var4 = (var4 + var27) | 0;
                      var7 = (var7 + var31) | 0;
                      var1 = (var1 + this.graphicsPixelsWidth) | 0;
                      var32 = (var32 + var34) | 0;
                      var35 = (var35 + var37) | 0;
                      var38 = (var38 + var40) | 0;
                    }
                  }

                  this.method2791(
                    this.graphicsPixels,
                    var19,
                    0,
                    0,
                    var1,
                    var4 >> 14,
                    var5 >> 14,
                    var7,
                    var30,
                    var32,
                    var35,
                    var38,
                    var33,
                    var36,
                    var39,
                  );
                  var5 = (var5 + var26) | 0;
                  var4 = (var4 + var27) | 0;
                  var7 = (var7 + var31) | 0;
                  var1 = (var1 + this.graphicsPixelsWidth) | 0;
                  var32 = (var32 + var34) | 0;
                  var35 = (var35 + var37) | 0;
                  var38 = (var38 + var40) | 0;
                }
              }
            }
          }
        } else if (var2 < this.Rasterizer3D_clipHeight) {
          if (var0 > this.Rasterizer3D_clipHeight) {
            var0 = this.Rasterizer3D_clipHeight;
          }

          if (var1 > this.Rasterizer3D_clipHeight) {
            var1 = this.Rasterizer3D_clipHeight;
          }

          var8 = (var8 << 9) - var5 * var30 + var30;
          if (var0 < var1) {
            var4 = var5 <<= 14;
            if (var2 < 0) {
              var4 = (var4 - var27 * var2) | 0;
              var5 = (var5 - var28 * var2) | 0;
              var8 = (var8 - var31 * var2) | 0;
              var2 = 0;
            }

            var3 <<= 14;
            if (var0 < 0) {
              var3 = (var3 - var0 * var26) | 0;
              var0 = 0;
            }

            var41 = var2 - this.centerY;
            var32 = (var32 + var34 * var41) | 0;
            var35 = (var35 + var37 * var41) | 0;
            var38 = (var38 + var40 * var41) | 0;
            if (var27 < var28) {
              var1 = (var1 - var0) | 0;
              var0 = (var0 - var2) | 0;
              var2 = this.rasterClipY[var2];

              while (true) {
                --var0;
                if (var0 < 0) {
                  while (true) {
                    --var1;
                    if (var1 < 0) {
                      return;
                    }

                    this.method2791(
                      this.graphicsPixels,
                      var19,
                      0,
                      0,
                      var2,
                      var4 >> 14,
                      var3 >> 14,
                      var8,
                      var30,
                      var32,
                      var35,
                      var38,
                      var33,
                      var36,
                      var39,
                    );
                    var4 = (var4 + var27) | 0;
                    var3 = (var3 + var26) | 0;
                    var8 = (var8 + var31) | 0;
                    var2 = (var2 + this.graphicsPixelsWidth) | 0;
                    var32 = (var32 + var34) | 0;
                    var35 = (var35 + var37) | 0;
                    var38 = (var38 + var40) | 0;
                  }
                }

                this.method2791(
                  this.graphicsPixels,
                  var19,
                  0,
                  0,
                  var2,
                  var4 >> 14,
                  var5 >> 14,
                  var8,
                  var30,
                  var32,
                  var35,
                  var38,
                  var33,
                  var36,
                  var39,
                );
                var4 = (var4 + var27) | 0;
                var5 = (var5 + var28) | 0;
                var8 = (var8 + var31) | 0;
                var2 = (var2 + this.graphicsPixelsWidth) | 0;
                var32 = (var32 + var34) | 0;
                var35 = (var35 + var37) | 0;
                var38 = (var38 + var40) | 0;
              }
            } else {
              var1 = (var1 - var0) | 0;
              var0 = (var0 - var2) | 0;
              var2 = this.rasterClipY[var2];

              while (true) {
                --var0;
                if (var0 < 0) {
                  while (true) {
                    --var1;
                    if (var1 < 0) {
                      return;
                    }

                    this.method2791(
                      this.graphicsPixels,
                      var19,
                      0,
                      0,
                      var2,
                      var3 >> 14,
                      var4 >> 14,
                      var8,
                      var30,
                      var32,
                      var35,
                      var38,
                      var33,
                      var36,
                      var39,
                    );
                    var4 = (var4 + var27) | 0;
                    var3 = (var3 + var26) | 0;
                    var8 = (var8 + var31) | 0;
                    var2 = (var2 + this.graphicsPixelsWidth) | 0;
                    var32 = (var32 + var34) | 0;
                    var35 = (var35 + var37) | 0;
                    var38 = (var38 + var40) | 0;
                  }
                }

                this.method2791(
                  this.graphicsPixels,
                  var19,
                  0,
                  0,
                  var2,
                  var5 >> 14,
                  var4 >> 14,
                  var8,
                  var30,
                  var32,
                  var35,
                  var38,
                  var33,
                  var36,
                  var39,
                );
                var4 = (var4 + var27) | 0;
                var5 = (var5 + var28) | 0;
                var8 = (var8 + var31) | 0;
                var2 = (var2 + this.graphicsPixelsWidth) | 0;
                var32 = (var32 + var34) | 0;
                var35 = (var35 + var37) | 0;
                var38 = (var38 + var40) | 0;
              }
            }
          } else {
            var3 = var5 <<= 14;
            if (var2 < 0) {
              var3 = (var3 - var27 * var2) | 0;
              var5 = (var5 - var28 * var2) | 0;
              var8 = (var8 - var31 * var2) | 0;
              var2 = 0;
            }

            var4 <<= 14;
            if (var1 < 0) {
              var4 = (var4 - var26 * var1) | 0;
              var1 = 0;
            }

            var41 = var2 - this.centerY;
            var32 = (var32 + var34 * var41) | 0;
            var35 = (var35 + var37 * var41) | 0;
            var38 = (var38 + var40 * var41) | 0;
            if (var27 < var28) {
              var0 = (var0 - var1) | 0;
              var1 = (var1 - var2) | 0;
              var2 = this.rasterClipY[var2];

              while (true) {
                --var1;
                if (var1 < 0) {
                  while (true) {
                    --var0;
                    if (var0 < 0) {
                      return;
                    }

                    this.method2791(
                      this.graphicsPixels,
                      var19,
                      0,
                      0,
                      var2,
                      var4 >> 14,
                      var5 >> 14,
                      var8,
                      var30,
                      var32,
                      var35,
                      var38,
                      var33,
                      var36,
                      var39,
                    );
                    var4 = (var4 + var26) | 0;
                    var5 = (var5 + var28) | 0;
                    var8 = (var8 + var31) | 0;
                    var2 = (var2 + this.graphicsPixelsWidth) | 0;
                    var32 = (var32 + var34) | 0;
                    var35 = (var35 + var37) | 0;
                    var38 = (var38 + var40) | 0;
                  }
                }

                this.method2791(
                  this.graphicsPixels,
                  var19,
                  0,
                  0,
                  var2,
                  var3 >> 14,
                  var5 >> 14,
                  var8,
                  var30,
                  var32,
                  var35,
                  var38,
                  var33,
                  var36,
                  var39,
                );
                var3 = (var3 + var27) | 0;
                var5 = (var5 + var28) | 0;
                var8 = (var8 + var31) | 0;
                var2 = (var2 + this.graphicsPixelsWidth) | 0;
                var32 = (var32 + var34) | 0;
                var35 = (var35 + var37) | 0;
                var38 = (var38 + var40) | 0;
              }
            } else {
              var0 = (var0 - var1) | 0;
              var1 = (var1 - var2) | 0;
              var2 = this.rasterClipY[var2];

              while (true) {
                --var1;
                if (var1 < 0) {
                  while (true) {
                    --var0;
                    if (var0 < 0) {
                      return;
                    }

                    this.method2791(
                      this.graphicsPixels,
                      var19,
                      0,
                      0,
                      var2,
                      var5 >> 14,
                      var4 >> 14,
                      var8,
                      var30,
                      var32,
                      var35,
                      var38,
                      var33,
                      var36,
                      var39,
                    );
                    var4 = (var4 + var26) | 0;
                    var5 = (var5 + var28) | 0;
                    var8 = (var8 + var31) | 0;
                    var2 = (var2 + this.graphicsPixelsWidth) | 0;
                    var32 = (var32 + var34) | 0;
                    var35 = (var35 + var37) | 0;
                    var38 = (var38 + var40) | 0;
                  }
                }

                this.method2791(
                  this.graphicsPixels,
                  var19,
                  0,
                  0,
                  var2,
                  var5 >> 14,
                  var3 >> 14,
                  var8,
                  var30,
                  var32,
                  var35,
                  var38,
                  var33,
                  var36,
                  var39,
                );
                var3 = (var3 + var27) | 0;
                var5 = (var5 + var28) | 0;
                var8 = (var8 + var31) | 0;
                var2 = (var2 + this.graphicsPixelsWidth) | 0;
                var32 = (var32 + var34) | 0;
                var35 = (var35 + var37) | 0;
                var38 = (var38 + var40) | 0;
              }
            }
          }
        }
      }
    }
  }

  method2791(
    var0: Int32Array,
    var1: Int32Array,
    var2: number,
    var3: number,
    var4: number,
    var5: number,
    var6: number,
    var7: number,
    var8: number,
    var9: number,
    var10: number,
    var11: number,
    var12: number,
    var13: number,
    var14: number,
  ): void {
    if (this.rasterClipEnable) {
      if (var6 > this.rasterClipX) {
        var6 = this.rasterClipX;
      }

      if (var5 < 0) {
        var5 = 0;
      }
    }

    if (var5 < var6) {
      var4 = (var4 + var5) | 0;
      var7 = (var7 + var5 * var8) | 0;
      let var17 = var6 - var5;
      let var15 = 0;
      let var16 = 0;
      let var18 = 0;
      let var19 = 0;
      let var20 = 0;
      let var21 = 0;
      let var22 = 0;
      let var23 = 0;
      if (this.lowMem) {
        var23 = var5 - this.centerX;
        var9 = (var9 + var23 * (var12 >> 3)) | 0;
        var10 = (var10 + (var13 >> 3) * var23) | 0;
        var11 = (var11 + var23 * (var14 >> 3)) | 0;
        var22 = var11 >> 12;
        if (var22 != 0) {
          var18 = (var9 / var22) | 0;
          var19 = (var10 / var22) | 0;
          if (var18 < 0) {
            var18 = 0;
          } else if (var18 > 4032) {
            var18 = 4032;
          }
        } else {
          var18 = 0;
          var19 = 0;
        }

        var9 = (var9 + var12) | 0;
        var10 = (var10 + var13) | 0;
        var11 = (var11 + var14) | 0;
        var22 = var11 >> 12;
        if (var22 != 0) {
          var20 = (var9 / var22) | 0;
          var21 = (var10 / var22) | 0;
          if (var20 < 0) {
            var20 = 0;
          } else if (var20 > 4032) {
            var20 = 4032;
          }
        } else {
          var20 = 0;
          var21 = 0;
        }

        var2 = (var18 << 20) + var19;
        var16 = ((var21 - var19) >> 3) + (((var20 - var18) >> 3) << 20);
        var17 >>= 3;
        var8 <<= 3;
        var15 = var7 >> 8;
        if (this.field1909) {
          if (var17 > 0) {
            do {
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var18 = var20;
              var19 = var21;
              var9 = (var9 + var12) | 0;
              var10 = (var10 + var13) | 0;
              var11 = (var11 + var14) | 0;
              var22 = var11 >> 12;
              if (var22 != 0) {
                var20 = (var9 / var22) | 0;
                var21 = (var10 / var22) | 0;
                if (var20 < 0) {
                  var20 = 0;
                } else if (var20 > 4032) {
                  var20 = 4032;
                }
              } else {
                var20 = 0;
                var21 = 0;
              }

              var2 = (var18 << 20) + var19;
              var16 = ((var21 - var19) >> 3) + (((var20 - var18) >> 3) << 20);
              var7 = (var7 + var8) | 0;
              var15 = var7 >> 8;
              --var17;
            } while (var17 > 0);
          }

          var17 = (var6 - var5) & 7;
          if (var17 > 0) {
            do {
              var3 = var1[(var2 >>> 26) + (var2 & 4032)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              --var17;
            } while (var17 > 0);
          }
        } else {
          if (var17 > 0) {
            do {
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var18 = var20;
              var19 = var21;
              var9 = (var9 + var12) | 0;
              var10 = (var10 + var13) | 0;
              var11 = (var11 + var14) | 0;
              var22 = var11 >> 12;
              if (var22 != 0) {
                var20 = (var9 / var22) | 0;
                var21 = (var10 / var22) | 0;
                if (var20 < 0) {
                  var20 = 0;
                } else if (var20 > 4032) {
                  var20 = 4032;
                }
              } else {
                var20 = 0;
                var21 = 0;
              }

              var2 = (var18 << 20) + var19;
              var16 = ((var21 - var19) >> 3) + (((var20 - var18) >> 3) << 20);
              var7 = (var7 + var8) | 0;
              var15 = var7 >> 8;
              --var17;
            } while (var17 > 0);
          }

          var17 = (var6 - var5) & 7;
          if (var17 > 0) {
            do {
              if ((var3 = var1[(var2 >>> 26) + (var2 & 4032)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              --var17;
            } while (var17 > 0);
          }
        }
      } else {
        var23 = var5 - this.centerX;
        var9 = (var9 + var23 * (var12 >> 3)) | 0;
        var10 = (var10 + (var13 >> 3) * var23) | 0;
        var11 = (var11 + var23 * (var14 >> 3)) | 0;
        var22 = var11 >> 14;
        if (var22 != 0) {
          var18 = (var9 / var22) | 0;
          var19 = (var10 / var22) | 0;
          if (var18 < 0) {
            var18 = 0;
          } else if (var18 > 16256) {
            var18 = 16256;
          }
        } else {
          var18 = 0;
          var19 = 0;
        }

        var9 = (var9 + var12) | 0;
        var10 = (var10 + var13) | 0;
        var11 = (var11 + var14) | 0;
        var22 = var11 >> 14;
        if (var22 != 0) {
          var20 = (var9 / var22) | 0;
          var21 = (var10 / var22) | 0;
          if (var20 < 0) {
            var20 = 0;
          } else if (var20 > 16256) {
            var20 = 16256;
          }
        } else {
          var20 = 0;
          var21 = 0;
        }

        var2 = (var18 << 18) + var19;
        var16 = ((var21 - var19) >> 3) + (((var20 - var18) >> 3) << 18);
        var17 >>= 3;
        var8 <<= 3;
        var15 = var7 >> 8;
        if (this.field1909) {
          if (var17 > 0) {
            do {
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var18 = var20;
              var19 = var21;
              var9 = (var9 + var12) | 0;
              var10 = (var10 + var13) | 0;
              var11 = (var11 + var14) | 0;
              var22 = var11 >> 14;
              if (var22 != 0) {
                var20 = (var9 / var22) | 0;
                var21 = (var10 / var22) | 0;
                if (var20 < 0) {
                  var20 = 0;
                } else if (var20 > 16256) {
                  var20 = 16256;
                }
              } else {
                var20 = 0;
                var21 = 0;
              }

              var2 = (var18 << 18) + var19;
              var16 = ((var21 - var19) >> 3) + (((var20 - var18) >> 3) << 18);
              var7 = (var7 + var8) | 0;
              var15 = var7 >> 8;
              --var17;
            } while (var17 > 0);
          }

          var17 = (var6 - var5) & 7;
          if (var17 > 0) {
            do {
              var3 = var1[(var2 & 16256) + (var2 >>> 25)];
              var0[var4++] =
                (((var15 * (var3 & 65280)) & 16711680) +
                  (((var3 & 16711935) * var15) & -16711936)) >>
                8;
              var2 = (var2 + var16) | 0;
              --var17;
            } while (var17 > 0);
          }
        } else {
          if (var17 > 0) {
            do {
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var18 = var20;
              var19 = var21;
              var9 = (var9 + var12) | 0;
              var10 = (var10 + var13) | 0;
              var11 = (var11 + var14) | 0;
              var22 = var11 >> 14;
              if (var22 != 0) {
                var20 = (var9 / var22) | 0;
                var21 = (var10 / var22) | 0;
                if (var20 < 0) {
                  var20 = 0;
                } else if (var20 > 16256) {
                  var20 = 16256;
                }
              } else {
                var20 = 0;
                var21 = 0;
              }

              var2 = (var18 << 18) + var19;
              var16 = ((var21 - var19) >> 3) + (((var20 - var18) >> 3) << 18);
              var7 = (var7 + var8) | 0;
              var15 = var7 >> 8;
              --var17;
            } while (var17 > 0);
          }

          var17 = (var6 - var5) & 7;
          if (var17 > 0) {
            do {
              if ((var3 = var1[(var2 & 16256) + (var2 >>> 25)]) != 0) {
                var0[var4] =
                  (((var15 * (var3 & 65280)) & 16711680) +
                    (((var3 & 16711935) * var15) & -16711936)) >>
                  8;
              }

              ++var4;
              var2 = (var2 + var16) | 0;
              --var17;
            } while (var17 > 0);
          }
        }
      }
    }
  }

  static method2794(var0: number, var1: number): number {
    var1 = ((var0 & 127) * var1) >> 7;
    if (var1 < 2) {
      var1 = 2;
    } else if (var1 > 126) {
      var1 = 126;
    }

    return (var0 & 65408) + var1;
  }
}
