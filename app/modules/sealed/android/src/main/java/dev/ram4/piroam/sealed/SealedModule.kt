package dev.ram4.piroam.sealed

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SealedModule : Module() {
  private val seal by lazy { Seal(appContext.reactContext ?: throw Exceptions.ReactContextLost()) }

  override fun definition() = ModuleDefinition {
    Name("PiRoamSealed")
    Function("publicKey") { seal.publicKey() }
    Function("open") { sealed: String -> seal.open(sealed) }
  }
}
