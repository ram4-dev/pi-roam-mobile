package android.content

/** Just what `Seal.kt` uses of Android's Context: private preferences, here in memory. */
class Context {
  private val files = mutableMapOf<String, SharedPreferences>()

  fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
    require(mode == MODE_PRIVATE)
    return files.getOrPut(name) { SharedPreferences() }
  }

  companion object {
    const val MODE_PRIVATE = 0
  }
}

class SharedPreferences {
  private val values = mutableMapOf<String, String>()

  fun getString(key: String, fallback: String?): String? = values[key] ?: fallback

  fun edit() = Editor()

  inner class Editor {
    private val pending = mutableMapOf<String, String>()

    fun putString(key: String, value: String): Editor = apply { pending[key] = value }

    fun commit(): Boolean {
      values += pending
      return true
    }
  }
}
