package cn.juniexd.nexttodo

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper

/** Finding on the local network the computer this app is paired with, when its address has changed
 * (docs/local/lan.md#地址变了): it announces a service named by its id. */
object Computers {
    private const val SERVICE = "_nexttodo._tcp"

    /** Looks for `computer` for at most `ms`, answering `done` once on the main thread: where it is,
     * `http://<ip>:<port>`, or null. */
    fun find(context: Context, computer: String, ms: Long, done: (String?) -> Unit) {
        val nsd = context.getSystemService(NsdManager::class.java)
        // Before T extension 7 (Android 12 and older, and 13 without it), Wi-Fi drops multicast packets
        // unless an app holds this, the computer's answers with them. None on a device without Wi-Fi.
        val multicast = context.applicationContext.getSystemService(WifiManager::class.java)?.createMulticastLock("nexttodo-find")
        multicast?.acquire()
        // What the system calls back with comes on its own threads: all of it goes on here, in order.
        val main = Handler(Looper.getMainLooper())
        var looking = true
        var resolving = false
        lateinit var discovery: NsdManager.DiscoveryListener
        fun end(server: String?, discovering: Boolean = true) {
            if (!looking) return
            looking = false
            main.removeCallbacksAndMessages(null)
            if (discovering) nsd.stopServiceDiscovery(discovery)
            multicast?.release()
            done(server)
        }
        val resolved = object : NsdManager.ResolveListener {
            override fun onResolveFailed(info: NsdServiceInfo, code: Int) {
                main.post { resolving = false }
            }

            override fun onServiceResolved(info: NsdServiceInfo) {
                // Its addresses from Android 14 on; it announces each network its own.
                @Suppress("DEPRECATION")
                val server = "http://${info.host.hostAddress}:${info.port}"
                main.post { end(server) }
            }
        }
        discovery = object : NsdManager.DiscoveryListener {
            override fun onServiceFound(info: NsdServiceInfo) {
                main.post {
                    if (!looking || resolving || info.serviceName != computer) return@post
                    resolving = true
                    // From Android 14 on, registerServiceInfoCallback, which goes on telling of changes.
                    @Suppress("DEPRECATION")
                    nsd.resolveService(info, resolved)
                }
            }

            override fun onStartDiscoveryFailed(type: String, code: Int) {
                main.post { end(null, discovering = false) }
            }

            override fun onDiscoveryStarted(type: String) {}

            override fun onDiscoveryStopped(type: String) {}

            override fun onStopDiscoveryFailed(type: String, code: Int) {}

            override fun onServiceLost(info: NsdServiceInfo) {}
        }
        nsd.discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, discovery)
        main.postDelayed({ end(null) }, ms)
    }
}
