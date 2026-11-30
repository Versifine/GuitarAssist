import { X, Smartphone, ShieldCheck } from 'lucide-react';
import type { ServerInfo } from '../types';

interface LanConnectModalProps {
  info: ServerInfo | null;
  onClose: () => void;
}

export function LanConnectModal({ info, onClose }: LanConnectModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-outline bg-surface p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-ink flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-primary" />
            安卓手机局域网连接
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-high"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!info ? (
          <div className="text-sm text-ink-muted py-6 text-center">正在获取局域网地址...</div>
        ) : (
          <>
            {info.qrSvg && (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-outline-soft bg-[#0e1118] p-4">
                <div
                  className="w-44 h-44 flex items-center justify-center"
                  dangerouslySetInnerHTML={{ __html: info.qrSvg }}
                />
                <span className="text-xs font-mono text-primary break-all text-center">
                  {info.preferredMobileUrl}
                </span>
              </div>
            )}

            <div className="space-y-2 text-xs font-mono">
              <div className="rounded-xl bg-surface-elevated border border-outline-soft p-3 space-y-1.5">
                <div className="text-ink-dim">本机地址</div>
                <div className="text-ink">{info.urls.localHttp}</div>
              </div>

              {info.urls.lanHttps && (
                <div className="rounded-xl bg-success-container/60 border border-success/40 p-3 space-y-1">
                  <div className="text-on-success-container flex items-center gap-1 font-sans font-semibold">
                    <ShieldCheck className="w-3.5 h-3.5 text-success" />
                    推荐手机 HTTPS（支持麦克风调音 / 录音 / 屏幕常亮）
                  </div>
                  <div className="text-on-success-container break-all">{info.urls.lanHttps}</div>
                  <div className="text-[11px] text-ink-muted font-sans">
                    首次在安卓 Chrome 打开自签名证书时点「高级 → 继续访问」即可。
                  </div>
                </div>
              )}

              {info.urls.lanHttp && (
                <div className="rounded-xl bg-surface-elevated border border-outline-soft p-3 space-y-1">
                  <div className="text-ink-dim">局域网 HTTP（免证书，节拍器/TAB 均可用）</div>
                  <div className="text-ink break-all">{info.urls.lanHttp}</div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
